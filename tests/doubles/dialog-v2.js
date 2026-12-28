/**
 * Doublure de `foundry.applications.api.DialogV2`, pour les tests du dialogue
 * « Jouer la carte » (et son banc d'essai en navigateur).
 *
 * Elle monte la fenêtre comme Foundry la monte — un élément `<dialog>`, son
 * en-tête, puis UN formulaire qui enveloppe le contenu et le pied des boutons —
 * et se comporte comme lui sur ce dont le module dépend :
 *  - un bouton est rendu avec son action dans `data-action` ;
 *  - les clics sont écoutés sur la FENÊTRE, en phase de remontée : un écouteur
 *    du module posé en capture passe donc toujours avant ;
 *  - cliquer un bouton appelle son callback `(event, button, dialog)`, puis
 *    ferme le dialogue, sauf `form.closeOnSubmit: false` ;
 *  - une chaîne remise comme contenu est NETTOYÉE (ses balises `<svg>` et ses
 *    écouteurs en ligne sautent), un élément est monté tel quel ;
 *  - une fermeture animée attend la fin de l'animation, `animate: false` ferme
 *    sur-le-champ ;
 *  - la touche Échap ferme le dialogue.
 *
 * Ce que la doublure ne peut pas garantir : qu'elle ressemble trait pour trait
 * au Foundry installé. Le dialogue ne s'appuie donc que sur ce qui est
 * documenté (`data-action`, les options, `render`, `close`, `element`).
 */
export default class DialogV2Double extends EventTarget {

    /** Les dialogues créés, du plus ancien au plus récent. */
    static instances = [];

    /** Durée (ms) d'une fermeture animée. */
    static CLOSE_ANIMATION = 1000;

    /**
     * Ferme et oublie tous les dialogues créés.
     *
     * @returns {void}
     */
    static reset() {
        DialogV2Double.instances.forEach(dialog => dialog.element?.remove());
        DialogV2Double.instances = [];
    }

    /**
     * @param {object} options - Les options du dialogue, comme Foundry les reçoit.
     */
    constructor(options = {}) {
        super();
        if (!options.buttons?.length) {
            throw new Error("You must define at least one entry in options.buttons");
        }
        this.options = options;
        /** La racine du dialogue dans la page, `null` tant qu'il n'est pas rendu. */
        this.element = null;
        /** Les actions soumises, dans l'ordre. */
        this.submitted = [];
        /** Les options de chaque appel à `close`. */
        this.closeCalls = [];
        /** Les touches que le cadre a reçues, dans l'ordre. */
        this.keys = [];
        DialogV2Double.instances.push(this);
    }

    /** @returns {boolean} Vrai si le dialogue a été rendu, puis fermé. */
    get closed() {
        return this.closeCalls.length > 0 && this.element === null;
    }

    /**
     * Rend le dialogue dans la page.
     *
     * @returns {Promise<DialogV2Double>} Le dialogue rendu.
     */
    async render() {
        const {window: frame = {}, classes = [], content, buttons} = this.options;
        const root = document.createElement("dialog");
        root.className = ["application", "dialog", ...classes].join(" ");
        root.setAttribute("open", "");
        root.innerHTML = "<header class=\"window-header\"><h1 class=\"window-title\"></h1>"
            + "<button type=\"button\" class=\"header-control\" data-action=\"close\"></button></header>"
            + "<section class=\"window-content\"><form class=\"dialog-form standard-form\" autocomplete=\"off\">"
            + "<div class=\"dialog-content standard-form\"></div><footer class=\"form-footer\"></footer>"
            + "</form></section>";
        root.querySelector(".window-title").textContent = frame.title ?? "";
        const holder = root.querySelector(".dialog-content");
        if (typeof content === "string") {
            holder.innerHTML = DialogV2Double.clean(content);
        } else if (content) {
            holder.append(content);
        }
        root.querySelector(".form-footer").innerHTML = buttons.map(button => {
            const icon = button.icon ? `<i class="${button.icon}"></i>` : "";
            return `<button type="${button.type ?? "submit"}" data-action="${button.action}" class="${button.class ?? ""}"`
                + `${button.default ? " autofocus" : ""}>${icon}<span>${button.label}</span></button>`;
        }).join("");

        root.addEventListener("click", (event) => {
            const target = event.target.closest?.("[data-action]");
            if (!target) return;
            if (target.dataset.action === "close") {
                this.close();
                return;
            }
            if (this.#button(target.dataset.action)) this.#submit(target, event);
        });
        root.querySelector("form").addEventListener("submit", event => this.#submit(event.submitter, event));
        root.addEventListener("keydown", (event) => {
            this.keys.push(event.key);
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            this.close();
        });

        document.body.append(root);
        this.element = root;
        root.querySelector("[autofocus]")?.focus();
        this.dispatchEvent(new Event("render"));
        return this;
    }

    /**
     * Ferme le dialogue.
     *
     * @param {object}  [options]
     * @param {boolean} [options.animate] - `false` : fermeture immédiate.
     *
     * @returns {Promise<DialogV2Double>} Le dialogue fermé.
     */
    async close(options = {}) {
        this.closeCalls.push(options);
        const root = this.element;
        if (!root) return this;
        if (options.animate !== false) {
            await new Promise(resolve => setTimeout(resolve, DialogV2Double.CLOSE_ANIMATION));
        }
        if (this.element !== root) return this;
        root.remove();
        this.element = null;
        this.dispatchEvent(new Event("close"));
        return this;
    }

    /**
     * Nettoie une chaîne HTML comme le fait Foundry d'un contenu remis en chaîne.
     *
     * @param {string} html - Le contenu.
     *
     * @returns {string} Le contenu sans ce que Foundry en retire.
     */
    static clean(html) {
        const holder = document.createElement("div");
        holder.innerHTML = html;
        holder.querySelectorAll("script, style, svg, iframe, object, embed").forEach(element => element.remove());
        holder.querySelectorAll("*").forEach(element => [...element.attributes]
            .filter(attribute => attribute.name.startsWith("on"))
            .forEach(attribute => element.removeAttribute(attribute.name)));
        return holder.innerHTML;
    }

    /**
     * @param {string} action - L'action d'un bouton.
     *
     * @returns {object|undefined} Le bouton de cette action, s'il existe.
     */
    #button(action) {
        return this.options.buttons.find(button => button.action === action);
    }

    /**
     * Soumet le dialogue par un bouton : son callback, puis la fermeture.
     *
     * @param {HTMLElement|null} target - Le bouton soumis.
     * @param {Event}            event  - Le clic, ou la soumission du formulaire.
     *
     * @returns {Promise<void>}
     */
    async #submit(target, event) {
        event.preventDefault();
        const button = this.#button(target?.dataset.action);
        this.submitted.push(target?.dataset.action ?? null);
        await button?.callback?.(event, target, this);
        if (this.options.form?.closeOnSubmit !== false) {
            await this.close({submitted: true});
        }
    }
}
