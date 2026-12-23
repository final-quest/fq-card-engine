/**
 * Pastilles des variables X et Y du dialogue « Jouer la carte » : le joueur ne
 * saisit plus un nombre, il clique UNE PASTILLE PAR VALEUR POSSIBLE, de la borne
 * basse à la borne haute du choix sélectionné.
 *
 * Aucune pastille n'est entourée à l'ouverture, et le bouton qui joue la carte
 * reste inactif tant qu'une variable attend sa valeur : le joueur ne peut pas
 * jouer sans s'être arrêté sur X. Un clic sur ce bouton inactif ne joue rien —
 * il fait clignoter les pastilles en attente.
 *
 * Une pastille grisée désigne une valeur que le personnage ne peut pas payer.
 * Elle reste cliquable : le moteur demeure seul juge au moment du jeu, et un
 * grisé calculé à l'affichage ne doit jamais interdire une valeur devenue
 * payable entre-temps.
 *
 * La valeur choisie vit sur la rangée de la variable (`data-value`) et rejoint
 * les données du formulaire par {@link XyPills.read} — `null` tant que rien
 * n'est choisi, comme le champ numérique vide que les pastilles remplacent.
 *
 * Une carte préparée a ses valeurs arrêtées : ses rangées les affichent sans
 * pastilles ({@link XyPills.fix}), jusqu'à ce que sa préparation soit annulée.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class XyPills {

    /** Classe de la rangée d'une variable (elle porte `data-variable` : `XXX` ou `YYY`). */
    static ROW_CLASS = "fq-play-xy-row";

    /** Classe du conteneur des pastilles d'une rangée. */
    static PILLS_CLASS = "fq-play-xy-pills";

    /** Classe d'une pastille. */
    static PILL_CLASS = "fq-play-xy-pill";

    /** Classe posée sur la pastille de la valeur choisie. */
    static SELECTED_CLASS = "fq-play-xy-pill--selected";

    /** Classe posée sur la pastille d'une valeur que le personnage ne peut pas payer. */
    static UNAFFORDABLE_CLASS = "fq-play-xy-pill--unaffordable";

    /** Classe posée sur une rangée dont les bornes ne laissent aucune valeur. */
    static EMPTY_CLASS = "fq-play-xy-row--empty";

    /** Classe du clignotement d'une rangée en attente, au clic sur le bouton inactif. */
    static NUDGE_CLASS = "fq-play-xy-row--nudge";

    /** Nombre de pastilles au-delà duquel une rangée se répartit sur deux lignes égales. */
    static #MAX_COLUMNS = 11;

    /**
     * @param {HTMLElement} root - La racine du dialogue.
     *
     * @returns {HTMLElement[]} Les rangées de variables du dialogue (aucune si la carte n'en demande pas).
     */
    static rows(root) {
        return [...root.querySelectorAll(`.${XyPills.ROW_CLASS}[data-variable]`)];
    }

    /**
     * @param {HTMLElement} row - La rangée d'une variable.
     *
     * @returns {number|null} La valeur choisie, ou null tant que rien n'est choisi.
     */
    static #valueOf(row) {
        const raw = row.dataset.value;
        return raw === undefined || raw === "" ? null : Number(raw);
    }

    /**
     * Entoure la pastille de la valeur donnée (aucune si `null`) et reporte la
     * valeur sur la rangée et dans son libellé (« X = 3 », « X = ? »).
     *
     * @param {HTMLElement} row   - La rangée d'une variable.
     * @param {number|null} value - La valeur choisie.
     *
     * @returns {void}
     */
    static #mark(row, value) {
        row.dataset.value = value === null ? "" : String(value);
        row.querySelectorAll(`.${XyPills.PILL_CLASS}`).forEach(pill => {
            const selected = value !== null && Number(pill.dataset.value) === value;
            pill.classList.toggle(XyPills.SELECTED_CLASS, selected);
            pill.setAttribute("aria-checked", String(selected));
        });
        const current = row.querySelector(".fq-play-xy-current");
        if (current) {
            current.textContent = value === null ? "?" : String(value);
        }
    }

    /**
     * Les valeurs choisies, telles que le formulaire du dialogue les attend.
     *
     * @param {HTMLElement} root - La racine du dialogue.
     *
     * @returns {Object<string, number|null>} Une entrée par variable demandée (`XXX`, `YYY`) :
     *          sa valeur, ou null tant que rien n'est choisi.
     */
    static read(root) {
        return Object.fromEntries(XyPills.rows(root).map(row => [row.dataset.variable, XyPills.#valueOf(row)]));
    }

    /**
     * @param {HTMLElement} root - La racine du dialogue.
     *
     * @returns {string[]} Les variables qui attendent encore leur valeur.
     */
    static missing(root) {
        return XyPills.rows(root).filter(row => XyPills.#valueOf(row) === null).map(row => row.dataset.variable);
    }

    /**
     * Nombre de colonnes d'une rangée : une seule ligne tant qu'elle tient, deux
     * lignes égales au-delà (12 valeurs : 6 et 6, plutôt que 11 et 1).
     *
     * @param {number} count - Le nombre de pastilles.
     *
     * @returns {number} Le nombre de colonnes.
     */
    static #columns(count) {
        return Math.max(1, count <= XyPills.#MAX_COLUMNS ? count : Math.ceil(count / 2));
    }

    /**
     * (Re)dessine les pastilles d'une variable, une par valeur de `min` à `max`.
     * La valeur déjà choisie est gardée si elle tient encore dans les bornes —
     * elles changent avec le choix sélectionné — et abandonnée sinon. Des bornes
     * qui ne laissent aucune valeur affichent `emptyText` à la place des pastilles.
     *
     * @param {HTMLElement} root     - La racine du dialogue.
     * @param {string}      variable - La variable : `XXX` ou `YYY`.
     * @param {{min: number, max: number}} bounds - Les bornes de la variable.
     * @param {object}      [options]
     * @param {function(number): boolean} [options.isUnaffordable] - True si le personnage ne peut pas payer cette valeur.
     * @param {string}      [options.unaffordableTitle] - L'infobulle d'une pastille grisée.
     * @param {string}      [options.emptyText]         - Le texte affiché quand aucune valeur n'est possible.
     *
     * @returns {void}
     */
    static render(root, variable, {min, max}, {isUnaffordable = () => false, unaffordableTitle = "", emptyText = ""} = {}) {
        const row = XyPills.rows(root).find(candidate => candidate.dataset.variable === variable);
        const holder = row?.querySelector(`.${XyPills.PILLS_CLASS}`);
        if (!holder) {
            return;
        }
        const first = Math.ceil(min);
        const last = Math.floor(max);
        const count = Math.max(0, last - first + 1);
        const kept = XyPills.#valueOf(row);
        const doc = root.ownerDocument;

        holder.replaceChildren();
        holder.style.setProperty("--fq-xy-columns", String(XyPills.#columns(count)));
        row.classList.toggle(XyPills.EMPTY_CLASS, count === 0);
        if (count === 0) {
            const none = doc.createElement("span");
            none.className = "fq-play-xy-none";
            none.textContent = emptyText;
            holder.append(none);
        }
        for (let value = first; value <= last; value++) {
            const pill = doc.createElement("button");
            pill.type = "button";
            pill.className = XyPills.PILL_CLASS;
            pill.dataset.value = String(value);
            pill.textContent = String(value);
            pill.setAttribute("role", "radio");
            if (isUnaffordable(value)) {
                pill.classList.add(XyPills.UNAFFORDABLE_CLASS);
                pill.title = unaffordableTitle;
            }
            holder.append(pill);
        }
        XyPills.#mark(row, kept !== null && kept >= first && kept <= last ? kept : null);
    }

    /**
     * Fige une variable sur une valeur déjà arrêtée — celle d'une carte préparée :
     * la rangée l'affiche (« X = 3 ») sans proposer de pastilles, et
     * {@link XyPills.read} la rend comme une valeur choisie. Un rendu ultérieur
     * ({@link XyPills.render}) ramène les pastilles, la valeur figée restant
     * choisie si elle tient dans les bornes : c'est ce qui arrive quand la
     * préparation est annulée.
     *
     * @param {HTMLElement} root     - La racine du dialogue.
     * @param {string}      variable - La variable : `XXX` ou `YYY`.
     * @param {number}      [value]  - La valeur arrêtée (absente : la variable reste en attente).
     *
     * @returns {void}
     */
    static fix(root, variable, value) {
        const row = XyPills.rows(root).find(candidate => candidate.dataset.variable === variable);
        if (!row) {
            return;
        }
        row.querySelector(`.${XyPills.PILLS_CLASS}`)?.replaceChildren();
        row.classList.remove(XyPills.EMPTY_CLASS);
        XyPills.#mark(row, Number.isFinite(value) ? value : null);
    }

    /**
     * Branche le choix d'une valeur au clic sur une pastille. L'écoute est
     * déléguée à la racine : les pastilles sont redessinées à chaque changement
     * de choix ou de valeur.
     *
     * @param {HTMLElement} root - La racine du dialogue.
     * @param {function(string, number): void} onChange - Appelé avec la variable et sa nouvelle valeur.
     *
     * @returns {void}
     */
    static bind(root, onChange) {
        root.addEventListener("click", (event) => {
            const pill = event.target.closest?.(`.${XyPills.PILL_CLASS}`);
            const row = pill?.closest(`.${XyPills.ROW_CLASS}`);
            if (!row) {
                return;
            }
            event.preventDefault();
            const value = Number(pill.dataset.value);
            if (XyPills.#valueOf(row) === value) {
                return;
            }
            XyPills.#mark(row, value);
            onChange(row.dataset.variable, value);
        });
    }

    /**
     * Rend inactif le bouton qui joue la carte tant qu'une variable attend sa
     * valeur : son clic est arrêté avant d'atteindre le bouton — dont Foundry
     * soumettrait sinon le callback — et les rangées en attente clignotent.
     *
     * L'écoute se fait en phase de CAPTURE, sur la racine, et doit être branchée
     * AVANT celle des boutons de choix ({@link ChoiceButtons.bind}) : elle juge
     * le bouton tel qu'il était avant le clic.
     *
     * @param {HTMLElement} root - La racine du dialogue.
     * @param {function(HTMLElement): boolean} isPlayButton - True si un clic sur ce bouton jouerait la carte.
     *
     * @returns {void}
     */
    static guardPlay(root, isPlayButton) {
        root.addEventListener("click", (event) => {
            if (!XyPills.missing(root).length) {
                return;
            }
            const button = event.target.closest?.("button");
            if (!button || !isPlayButton(button)) {
                return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            XyPills.nudge(root);
        }, true);
    }

    /**
     * Fait clignoter les rangées qui attendent leur valeur. La classe est retirée
     * puis reposée pour que l'animation reparte à chaque appel.
     *
     * @param {HTMLElement} root - La racine du dialogue.
     *
     * @returns {void}
     */
    static nudge(root) {
        XyPills.rows(root).filter(row => XyPills.#valueOf(row) === null).forEach(row => {
            row.classList.remove(XyPills.NUDGE_CLASS);
            // Lecture de mise en page : force le navigateur à constater le retrait.
            void row.offsetWidth;
            row.classList.add(XyPills.NUDGE_CLASS);
        });
    }
}
