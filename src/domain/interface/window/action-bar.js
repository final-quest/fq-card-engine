import HandBoard from "./hand-board.js";
import HandLayout from "./hand-layout.js";
import CardEncyclopediaWindow from "./card-encyclopedia-window.js";
import LevelUp from "../advancement/level-up.js";
import PlayerActions from "../player-actions.js";

/**
 * Barre d'actions : une rangée de boutons qui tient lieu de barre de macros,
 * que le joueur peut rappeler d'un clic.
 *
 * Elle se pose à deux endroits (cf. {@link ActionBar.place}). En disposition
 * « main principale », dans le conteneur des mains, à la suite des plaques de
 * la main principale — là où se tenait sa plaque de boutons : les mains
 * descendent alors dans la place que la barre de macros laisse libre. Sa
 * place ne tient qu'aux plaques, jamais aux cartes (cf.
 * {@link ActionBar.anchor}) : une main qui s'élargit ne la déplace pas. Barres
 * empilées, à la place même de la barre de macros.
 *
 * Elle porte deux familles de boutons. Ceux de la main — choisir le
 * personnage, piocher, ouvrir la main, « ⋯ » — sont ceux de la barre latérale
 * d'une main (même gabarit, `hand-tools.hbs`), rapatriés ici pour la main
 * principale ; la barre latérale de celle-ci s'efface alors. Les tuiles sont
 * les gestes que portaient les macros de joueur : attaquer à l'arme de mêlée
 * ou à distance, reprendre son souffle, terminer son tour, ouvrir sa fiche ou
 * sa bibliothèque, monter de niveau, consulter l'encyclopédie.
 *
 * Aucun geste n'est refait ici : chaque bouton appelle ce qu'appelle la macro
 * ou le bouton de main correspondant (`PlayerActions`, `HandBoard`, `LevelUp`).
 * Les macros restent dans leur compendium, pour qui éteint la barre.
 *
 * Une tuile dont le geste serait refusé se grise, et son infobulle dit
 * pourquoi ; les tuiles d'arme montrent l'arme équipée et ce qu'elle coûte.
 * Un clic sur une tuile grisée part quand même : le moteur publie alors son
 * propre avertissement.
 *
 * Ce module désigne, peint et branche ; tout le dessin vit dans
 * `styles/card-engine/action-bar.css`.
 */
export default class ActionBar {

    /** Nom du réglage client qui installe la barre d'actions. */
    static SETTING = "ActionBar";

    /** Nom du réglage client, hors du menu, qui rappelle la barre de macros à sa place. */
    static MACROS_SETTING = "ActionBarMacros";

    /** Le gabarit de la barre. */
    static TEMPLATE = "modules/fq-card-engine/src/templates/board/action-bar.hbs";

    /** Classe posée sur le corps de page quand la barre tient la place des macros. */
    static BODY_CLASS = "fq-action-bar-on";

    /** Classe posée sur la barre quand elle se tient dans le conteneur des mains. */
    static DOCKED_CLASS = "fq-action-bar--docked";

    /** Classe posée sur le conteneur des mains quand les réserves passent sous le nom. */
    static STACKED_CLASS = "fq-plates-stacked";

    /** Classe posée sur la barre quand ses tuiles se resserrent pour tenir. */
    static COMPACT_CLASS = "fq-action-bar--compact";

    /** Classe posée sur la barre quand elle se range sous la main, faute de toute autre place. */
    static BELOW_CLASS = "fq-action-bar--below";

    /**
     * L'air laissé entre les plaques et la barre, en pixels : la plaque de
     * réserves s'élargit le temps d'un survol de carte, de l'écart que son jeu
     * coûterait — de quoi en loger deux sans toucher la barre.
     */
    static PLATES_GAP = 72;

    /** Le même air quand les réserves sont sous le nom, sur un écran où la place manque : un écart y tient. */
    static STACKED_GAP = 48;

    /** Ce que l'aperçu de coût ajoute à une plaque (cf. `CostPreview`) : l'ancrage l'ignore. */
    static PREVIEW_SELECTOR = ".fq-cost-delta";

    /** Ce qu'une tuile dit quand son geste n'a aucun personnage à qui s'appliquer. */
    static NO_ACTOR_KEY = "FQCARDENGINE.WarningNoPlayableActor";

    /**
     * Les tuiles, dans l'ordre d'affichage : identifiant, libellé, illustration
     * (celle de la macro correspondante) et geste. `weapon` désigne une tuile
     * d'arme par son jeton ; `refusal` rend le motif qui grise la tuile ;
     * `needsActor` la grise faute de personnage ; `split` la sépare de la
     * précédente.
     */
    static ACTIONS = Object.freeze([
        {
            id: "melee",
            label: "FQCARDENGINE.ActionBarMelee",
            img: "icons/weapons/swords/scimitar-guard-gold.webp",
            weapon: "@wpnM",
            run: actor => PlayerActions.attack("@wpnM", actor)
        },
        {
            id: "ranged",
            label: "FQCARDENGINE.ActionBarRanged",
            img: "icons/weapons/bows/shortbow-recurve-yellow.webp",
            weapon: "@wpnR",
            run: actor => PlayerActions.attack("@wpnR", actor)
        },
        {
            id: "breath",
            label: "FQCARDENGINE.ActionBarCatchBreath",
            img: "icons/magic/movement/abstract-ribbons-red-orange.webp",
            needsActor: true,
            refusal: () => PlayerActions.catchBreathRefusal(),
            run: actor => PlayerActions.catchBreath(actor ?? undefined)
        },
        {
            id: "endTurn",
            label: "FQCARDENGINE.ActionBarEndTurn",
            img: "icons/magic/time/hourglass-tilted-glowing-gold.webp",
            refusal: () => PlayerActions.endTurnRefusal(),
            run: () => PlayerActions.endTurn()
        },
        {
            id: "sheet",
            label: "FQCARDENGINE.ActionBarSheet",
            img: "icons/sundries/documents/document-official-capital.webp",
            split: true,
            needsActor: true,
            run: actor => PlayerActions.openSheet(actor ?? undefined)
        },
        {
            id: "library",
            label: "FQCARDENGINE.OpenDeck",
            img: "icons/sundries/books/book-embossed-bound-brown.webp",
            needsActor: true,
            run: actor => PlayerActions.openLibrary(actor ?? undefined)
        },
        {
            id: "levelUp",
            label: "FQCARDENGINE.ActionBarLevelUp",
            img: "icons/magic/light/explosion-star-glow-orange.webp",
            refusal: actor => LevelUp.refusal(actor),
            run: actor => LevelUp.open(actor ?? undefined)
        },
        {
            id: "encyclopedia",
            label: "FQCARDENGINE.ActionBarEncyclopedia",
            img: "icons/sundries/gaming/game-playing-cards-deck.webp",
            run: () => CardEncyclopediaWindow.open()
        }
    ]);

    /**
     * Les boutons de main rapatriés, par la valeur de leur `data-hand-tool` :
     * chacun appelle, sur la main principale, ce qu'appelle le même bouton de
     * sa barre latérale.
     */
    static HAND_TOOLS = Object.freeze({
        choose: bar => bar.chooseActorDialog(),
        draw: bar => bar.drawCard(),
        hand: bar => bar.openStackWindow()
    });

    /** La barre posée dans la page. */
    static #root = null;

    /** Le repeint regroupé (cf. {@link ActionBar.requestRefresh}). */
    static #debounced = null;

    /** L'ancrage retenu : la main et le personnage qu'il vaut, et la largeur de chacune de leurs plaques. */
    static #anchored = {key: "", widths: []};

    /** La rangée de plaques surveillée, et ce qui la surveille (cf. {@link ActionBar.anchor}). */
    static #watched = {plates: null, observer: null};

    /**
     * Indique si le joueur a installé la barre d'actions (réglage client, actif
     * par défaut).
     *
     * @returns {boolean} True si la barre est installée.
     */
    static enabled() {
        return game.settings.get(FqCardEngineModule.moduleName, ActionBar.SETTING) !== false;
    }

    /**
     * Indique si la barre tient en ce moment la place des macros : elle est
     * installée, et le joueur n'a pas rappelé la barre de macros.
     *
     * @returns {boolean} True si la barre d'actions est affichée.
     */
    static shown() {
        return ActionBar.enabled()
            && game.settings.get(FqCardEngineModule.moduleName, ActionBar.MACROS_SETTING) !== true;
    }

    /**
     * Le personnage que la barre décrit : celui de la main principale — la main
     * dont elle porte les boutons — et, faute de main posée devant, celui que
     * viserait une macro (cf. `PlayerActions.actor`), sans avertir.
     *
     * @returns {?object} Le personnage, ou null.
     */
    static actor() {
        const main = HandLayout.focused() ? HandLayout.mainBar()?.currentActor : null;
        return main ?? PlayerActions.actor({silent: true}) ?? null;
    }

    /**
     * Rend la barre, la branche, la pose dans la page (cf.
     * {@link ActionBar.place}), puis l'accorde aux réglages. Sans effet si elle
     * est déjà rendue.
     *
     * @returns {Promise<void>}
     */
    static async mount() {
        if (ActionBar.#root) {
            ActionBar.apply();
            return;
        }
        const html = await foundry.applications.handlebars.renderTemplate(ActionBar.TEMPLATE, {
            manualActions: HandBoard.buildTemplateData(0).manualActions,
            actions: ActionBar.ACTIONS.map(({id, label, img, split}) =>
                ({id, img, split: split === true, label: game.i18n.localize(label)})),
            showMacros: game.i18n.localize("FQCARDENGINE.ActionBarShowMacros")
        });
        const holder = document.createElement("div");
        holder.innerHTML = html;
        const root = holder.firstElementChild;
        if (!root) {
            return;
        }
        root.addEventListener("click", event => ActionBar.onClick(event));
        ActionBar.#root = root;
        // La barre latérale de Foundry se replie et se déplie en glissant : la
        // place qu'elle laisse ne se mesure qu'une fois le glissement fini.
        const sidebar = document.getElementById("sidebar");
        if (sidebar && typeof globalThis.ResizeObserver === "function") {
            new globalThis.ResizeObserver(() => ActionBar.requestRefresh()).observe(sidebar);
        }
        ActionBar.addHotbarSwitch(document.getElementById("hotbar"));
        ActionBar.apply();
    }

    /**
     * Pose la barre là où la disposition des mains la veut. En disposition
     * « main principale », dans le conteneur des mains, juste après la pile :
     * elle y tient la place de la plaque de boutons de la main principale, à la
     * suite de ses plaques (cf. {@link ActionBar.anchor}). Barres empilées, ou tant que le conteneur des mains n'est pas dans la
     * page, juste avant la barre de macros. Sans effet si elle y est déjà.
     *
     * Elle n'entre pas DANS la pile ni dans une main : une main retirée, ou la
     * pile repliée, ne l'emporte pas.
     *
     * @returns {boolean} True si la barre a changé de place.
     */
    static place() {
        const root = ActionBar.#root;
        if (!root) {
            return false;
        }
        const stack = HandLayout.focused() ? document.getElementById("fq-card-engine-hands-container") : null;
        const hotbar = document.getElementById("hotbar");
        const parent = stack?.parentElement ?? hotbar?.parentElement ?? document.getElementById("ui-bottom");
        root.classList.toggle(ActionBar.DOCKED_CLASS, !!stack);
        if (!parent || (root.parentElement === parent
            && (stack ? root.previousElementSibling === stack : root.nextElementSibling === hotbar))) {
            return false;
        }
        if (stack) {
            stack.after(root);
        } else if (hotbar) {
            parent.insertBefore(root, hotbar);
        } else {
            parent.appendChild(root);
        }
        return true;
    }

    /**
     * Ancre la barre à la suite des plaques de la main principale — nom, puis
     * réserves : la fin des plaques, plus l'air qui les sépare de la barre, est
     * posée sur elle (`--fq-action-bar-x`), et le CSS l'y place. Les cartes n'y
     * comptent pas : une main qui s'élargit ne déplace pas la barre.
     *
     * Les plaques, elles, changent de largeur : à chaque réserve qui gagne ou
     * perd un chiffre, et le temps d'un survol de carte, quand l'aperçu de coût
     * s'y ajoute. La barre ne doit trembler ni à chaque carte jouée ni à chaque
     * carte survolée : pour une même main et un même personnage, la largeur
     * retenue de chaque plaque ne fait que croître, et une mesure prise pendant
     * un aperçu est écartée. Elle repart de la mesure quand la main principale
     * ou son personnage change. Les plaques sont surveillées : l'une d'elles
     * repeinte plus large ré-ancre.
     *
     * La place manque quand la barre passerait sous ce que Foundry tient à
     * droite ({@link ActionBar.limit}). La barre garde alors sa rangée
     * aussi longtemps que possible, et ce sont les plaques qui cèdent : les
     * réserves passent sous le nom ({@link ActionBar.STACKED_CLASS}), puis les
     * tuiles se resserrent ({@link ActionBar.COMPACT_CLASS}). Faute de mieux
     * seulement, la barre se range sous la main ({@link ActionBar.BELOW_CLASS}).
     *
     * Sans effet hors du conteneur des mains — ou quand il est déplaçable, ou
     * que les macros tiennent la place de la barre —, où elle n'a rien à suivre.
     *
     * @returns {void}
     */
    static anchor() {
        const root = ActionBar.#root;
        if (!root) {
            return;
        }
        const container = document.getElementById("fq-card-engine-container");
        const follows = root.classList.contains(ActionBar.DOCKED_CLASS) && ActionBar.shown()
            && !container?.classList.contains("fq-card-engine-draggable");
        const main = follows ? HandLayout.mainBar() : null;
        const plates = main?.html?.[0]?.querySelector(".fq-hand-plates") ?? null;
        ActionBar.#watch(plates);
        if (!plates) {
            ActionBar.#anchored = {key: "", widths: []};
            root.style.removeProperty("--fq-action-bar-x");
            root.classList.remove(ActionBar.COMPACT_CLASS, ActionBar.BELOW_CLASS);
            container?.classList.remove(ActionBar.STACKED_CLASS);
            return;
        }

        const key = `${main.id}:${main.currentActor?.id ?? ""}`;
        const same = key === ActionBar.#anchored.key;
        let widths = ActionBar.#anchored.widths;
        if (!same || !plates.querySelector(ActionBar.PREVIEW_SELECTOR)) {
            widths = Array.from(plates.children, (plate, i) => {
                const width = Math.ceil(plate.getBoundingClientRect().width || 0);
                return same ? Math.max(width, widths[i] ?? 0) : width;
            });
            ActionBar.#anchored = {key, widths};
        }

        // La rangée des plaques, côte à côte puis empilées, depuis le bord du conteneur.
        const origin = root.parentElement.getBoundingClientRect().left;
        const left = plates.getBoundingClientRect().left - origin;
        const shown = widths.filter(width => width > 0);
        const gap = parseFloat(getComputedStyle(plates).columnGap) || 0;
        const row = left + shown.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, shown.length - 1);
        const stack = left + Math.max(0, ...shown);
        const limit = ActionBar.limit();
        const [wide, narrow] = ActionBar.#widths(root);

        const fit = [
            {stacked: false, compact: false, x: row + ActionBar.PLATES_GAP, width: wide},
            {stacked: true, compact: false, x: stack + ActionBar.STACKED_GAP, width: wide},
            {stacked: true, compact: true, x: stack + ActionBar.STACKED_GAP, width: narrow}
        ].find(option => origin + option.x + option.width <= limit) ?? null;

        container?.classList.toggle(ActionBar.STACKED_CLASS, fit?.stacked === true);
        root.classList.toggle(ActionBar.COMPACT_CLASS, fit?.compact === true);
        root.classList.toggle(ActionBar.BELOW_CLASS, !fit);
        if (fit) {
            root.style.setProperty("--fq-action-bar-x", `${Math.ceil(fit.x)}px`);
        } else {
            root.style.removeProperty("--fq-action-bar-x");
        }
    }

    /**
     * Le bord que la barre ne doit pas franchir vers la droite : celui de la
     * barre latérale de Foundry, ou celui de la saisie du chat quand elle se
     * tient hors d'elle, au bas de l'écran — barre latérale repliée, ou ouverte
     * sur un autre onglet. Les messages qui surgissent au-dessus de cette
     * saisie ne comptent pas : ils passent. À défaut, le bord de la fenêtre.
     *
     * @returns {number} L'abscisse du bord, en pixels.
     */
    static limit() {
        const lefts = ["chat-message", "sidebar"]
            .map(id => document.getElementById(id)?.getBoundingClientRect())
            .filter(rect => rect?.width > 0)
            .map(rect => rect.left);
        return lefts.length ? Math.min(...lefts) : window.innerWidth;
    }

    /**
     * La largeur de la barre, tuiles à leur taille puis resserrées. Les deux se
     * mesurent en posant tour à tour la classe : la barre retrouve ensuite
     * l'état qu'elle avait.
     *
     * @param {HTMLElement} root - La barre.
     *
     * @returns {number[]} Sa largeur ordinaire, puis sa largeur resserrée.
     */
    static #widths(root) {
        const compact = root.classList.contains(ActionBar.COMPACT_CLASS);
        root.classList.remove(ActionBar.COMPACT_CLASS);
        const wide = root.offsetWidth;
        root.classList.add(ActionBar.COMPACT_CLASS);
        const narrow = root.offsetWidth;
        root.classList.toggle(ActionBar.COMPACT_CLASS, compact);
        return [wide, narrow];
    }

    /**
     * Surveille la rangée de plaques de la main principale, et elle seule : une
     * plaque repeinte — un nom, une réserve — ré-ancre la barre.
     *
     * @param {?HTMLElement} plates - La rangée à surveiller, ou null pour ne plus rien surveiller.
     *
     * @returns {void}
     */
    static #watch(plates) {
        const watched = ActionBar.#watched;
        if (watched.plates === plates) {
            return;
        }
        watched.observer?.disconnect();
        watched.plates = plates;
        watched.observer = null;
        if (plates && typeof globalThis.ResizeObserver === "function") {
            watched.observer = new globalThis.ResizeObserver(() => ActionBar.anchor());
            for (const plate of plates.children) {
                watched.observer.observe(plate);
            }
        }
    }

    /**
     * Accorde la page aux réglages : pose la barre à sa place, marque le corps
     * de page quand elle tient lieu de barre de macros — c'est cette marque qui
     * masque la barre de macros et la barre latérale de la main principale —,
     * puis repeint. La place de la main principale dépend de ce qui se tient au
     * bout de sa rangée de plaques : elle est remesurée.
     *
     * @returns {void}
     */
    static apply() {
        ActionBar.place();
        document.body?.classList.toggle(ActionBar.BODY_CLASS, ActionBar.shown());
        document.getElementById("hotbar")
            ?.querySelector(".fq-action-bar-switch")
            ?.classList.toggle("fq-action-bar-switch--off", !ActionBar.enabled());
        // Les macros reprennent la place : les plaques retrouvent leur rangée.
        if (!ActionBar.shown()) {
            ActionBar.anchor();
        }
        HandLayout.measure();
        FqCardEngineModule.updateViewport?.();
        ActionBar.refresh();
    }

    /**
     * Rappelle la barre de macros à sa place, ou la rend à la barre d'actions.
     * Le choix est retenu par joueur ; la page s'y accorde par le `onChange` du
     * réglage.
     *
     * @param {boolean} shown - True pour afficher la barre de macros.
     *
     * @returns {Promise<*>} L'écriture du réglage.
     */
    static showMacros(shown) {
        return game.settings.set(FqCardEngineModule.moduleName, ActionBar.MACROS_SETTING, shown === true);
    }

    /**
     * Ajoute à la barre de macros de Foundry le bouton qui rend sa place à la
     * barre d'actions. Foundry redessine sa barre à chaque changement de macro :
     * le bouton est reposé à chaque rendu (`renderHotbar`), une seule fois.
     *
     * @param {?HTMLElement} hotbar - L'élément de la barre de macros.
     *
     * @returns {void}
     */
    static addHotbarSwitch(hotbar) {
        const controls = hotbar?.querySelector?.("#hotbar-controls-right");
        if (!controls || controls.querySelector(".fq-action-bar-switch")) {
            return;
        }
        const label = game.i18n.localize("FQCARDENGINE.ActionBarShowActions");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ui-control fa-solid fa-hand-fist icon fq-action-bar-switch";
        button.classList.toggle("fq-action-bar-switch--off", !ActionBar.enabled());
        button.dataset.tooltip = "";
        button.setAttribute("aria-label", label);
        button.addEventListener("click", () => ActionBar.showMacros(false));
        controls.appendChild(button);
    }

    /**
     * L'état d'une tuile pour un personnage : son libellé, son illustration,
     * les coûts à afficher et ce qui la grise.
     *
     * @param {object}  action  - La tuile (entrée de {@link ActionBar.ACTIONS}).
     * @param {?object} [actor] - Le personnage que la barre décrit.
     *
     * @returns {{label: string, img: string, costs: object[], refusal: ?string}} L'état de la tuile.
     */
    static stateOf(action, actor) {
        const label = game.i18n.localize(action.label);
        if (action.weapon) {
            const {weapon, costs, refusal} = PlayerActions.weaponAttack(actor, action.weapon);
            return {
                label: weapon?.name ? `${label} — ${weapon.name}` : label,
                img: weapon?.img ?? action.img,
                costs,
                refusal
            };
        }
        const refusal = action.needsActor && !actor
            ? game.i18n.localize(ActionBar.NO_ACTOR_KEY)
            : (action.refusal?.(actor) ?? null);
        return {label, img: action.img, costs: [], refusal};
    }

    /**
     * Repeint les tuiles pour le personnage que la barre décrit, après avoir
     * remis la barre à sa place et à la suite des plaques de la main principale,
     * qui ont pu changer. Sans effet
     * tant que la barre n'est pas rendue, ou quand les macros tiennent sa place.
     *
     * @returns {void}
     */
    static refresh() {
        const root = ActionBar.#root;
        if (!root || !ActionBar.shown()) {
            return;
        }
        // La disposition des mains a pu changer depuis la dernière pose.
        if (ActionBar.place()) {
            HandLayout.measure();
            FqCardEngineModule.updateViewport?.();
        }
        ActionBar.anchor();
        const actor = ActionBar.actor();
        for (const action of ActionBar.ACTIONS) {
            const tile = root.querySelector(`[data-fq-action="${action.id}"]`);
            if (tile) {
                ActionBar.paint(tile, ActionBar.stateOf(action, actor));
            }
        }
    }

    /**
     * Peint une tuile d'après son état : illustration, pastilles de coût, grisé
     * et infobulle — le libellé, ce que le geste coûte, puis ce qui l'empêche.
     * Les textes sont posés par `textContent` et `data-tooltip-text` : un nom
     * d'arme n'est jamais du HTML.
     *
     * @param {HTMLElement} tile  - La tuile.
     * @param {object}      state - Son état (cf. {@link ActionBar.stateOf}).
     *
     * @returns {void}
     */
    static paint(tile, {label, img, costs, refusal}) {
        const icon = tile.querySelector(".fq-action-icon");
        if (icon && icon.getAttribute("src") !== img) {
            icon.setAttribute("src", img);
        }
        tile.querySelector(".fq-action-costs")?.replaceChildren(...costs.map(cost => {
            const chip = document.createElement("span");
            chip.className = `fq-action-cost ${cost.cssClass}`;
            chip.textContent = `${cost.value} ${cost.short}`;
            return chip;
        }));

        const price = costs.map(cost => `${cost.value} ${cost.short}`).join(", ");
        const text = [price ? `${label} (${price})` : label, refusal].filter(Boolean).join(" — ");
        tile.dataset.tooltipText = text;
        tile.setAttribute("aria-label", text);
        tile.classList.toggle("fq-action-tile--off", !!refusal);
        tile.setAttribute("aria-disabled", refusal ? "true" : "false");
    }

    /**
     * Demande un repeint, regroupé : un seul jeu de carte change plusieurs
     * réserves et pose plusieurs effets d'affilée.
     *
     * @returns {void}
     */
    static requestRefresh() {
        if (!ActionBar.#debounced) {
            ActionBar.#debounced = foundry.utils.debounce(() => ActionBar.refresh(), 60);
        }
        ActionBar.#debounced();
    }

    /**
     * Prend le clic reçu par la barre et lance le geste du bouton visé : un
     * bouton de main sur la main principale, « ⋯ » sur les outils des mains, la
     * bascule vers les macros, ou une tuile pour le personnage de la barre.
     *
     * @param {Event} event - Le clic.
     *
     * @returns {*} Ce que rend le geste lancé, ou rien.
     */
    static onClick(event) {
        const tool = event.target?.closest?.("[data-hand-tool]")?.dataset.handTool;
        if (tool === "tools") {
            return HandLayout.toggleTools();
        }
        if (tool) {
            const bar = HandLayout.mainBar();
            if (!bar) {
                ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoHandSelected"));
                return undefined;
            }
            return ActionBar.HAND_TOOLS[tool]?.(bar);
        }
        const id = event.target?.closest?.("[data-fq-action]")?.dataset.fqAction;
        if (id === "macros") {
            return ActionBar.showMacros(true);
        }
        return ActionBar.ACTIONS.find(action => action.id === id)?.run(ActionBar.actor());
    }

    /**
     * Remet le module à zéro : barre posée, ancrage et repeint en attente. Sert aux
     * tests, qui partagent l'état statique de la classe.
     *
     * @returns {void}
     */
    static reset() {
        ActionBar.#watch(null);
        ActionBar.#root?.remove();
        ActionBar.#root = null;
        ActionBar.#debounced = null;
        ActionBar.#anchored = {key: "", widths: []};
        document.getElementById("fq-card-engine-container")?.classList.remove(ActionBar.STACKED_CLASS);
    }
}
