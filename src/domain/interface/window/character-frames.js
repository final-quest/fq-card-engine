import ActorContext from "../../actor-context.js";
import CombatView from "../../combat-view.js";
import {actorOf, actorsWithHand} from "../../trading/card-stacks.js";
import HandBoard from "./hand-board.js";
import {DEATH_SAVE_COUNT, downState} from "./down-banner.js";
import HandLayout from "./hand-layout.js";
import CostPreview from "./cost-preview.js";
import {reservesOf, scoresSummary, shownScoresOf} from "./character-scores.js";

const TEMPLATE = "modules/fq-card-engine/src/templates/board/character-frames.hbs";
const ROOT_ID = "fq-character-frames";

/**
 * Le signe du bouton qui masque et rend les cadres : un œil, barré d'un trait
 * quand ils sont masqués (cf. `character-frames.css`).
 */
const TOGGLE_ICON = "<svg viewBox=\"0 0 16 10\" width=\"15\" height=\"9\" fill=\"none\" aria-hidden=\"true\">"
    + "<path d=\"M1 5C3 1.6 5.4 0.8 8 0.8S13 1.6 15 5C13 8.4 10.6 9.2 8 9.2S3 8.4 1 5Z\""
    + " stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"/>"
    + "<circle cx=\"8\" cy=\"5\" r=\"1.9\" fill=\"currentColor\"/>"
    + "<line class=\"fq-frames-toggle-slash\" x1=\"3\" y1=\"9.4\" x2=\"13\" y2=\"0.6\""
    + " stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\"/></svg>";

/**
 * Cadres de personnage : un panneau détaché des barres de main, qui affiche en
 * grand les points de vie et les réserves FQ des personnages que l'utilisateur
 * joue, et en compact ceux de ses alliés. Il dit aussi à qui est le tour, et
 * qui est à terre. Il ne paraît qu'en combat, et pour ceux qui y sont engagés.
 *
 * Sa taille est fixe à l'écran : il reste lisible quel que soit le zoom de la
 * scène. Il se déplace par sa poignée, et sa position est gardée par joueur.
 *
 * Un bouton, à côté de la poignée, masque les cadres et les rend : masqué, le
 * panneau ne garde que sa poignée et ce bouton. Ce choix est un réglage client
 * hors du menu (`ShowCharacterFrames`) : Foundry le garde dans le stockage
 * local du navigateur, par joueur et par poste.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CharacterFrames {

    /** Le réglage client, hors du menu, qui dit si les cadres sont affichés ou masqués. */
    static SETTING = "ShowCharacterFrames";

    /** Le réglage client qui affiche les scores (critique, esquive, bonus) sur les cadres. */
    static SCORES_SETTING = "ShowFrameScores";

    /** Les réglages client qui gardent la position du panneau. */
    static POSITION_SETTINGS = Object.freeze({x: "CharacterFramesX", y: "CharacterFramesY"});

    /**
     * Au-delà de ce maximum, une réserve n'est plus détaillée point par point :
     * une rangée de vingt pions ne se compte plus, une jauge continue la
     * remplace.
     */
    static PIP_LIMIT = 12;

    /**
     * Ce que la fenêtre doit toujours laisser voir du panneau (px), pour que sa
     * poignée reste attrapable où qu'on l'ait posé.
     */
    static KEEP_VISIBLE = Object.freeze({x: 48, y: 24});

    /** Numéro du rendu en cours : un rendu dépassé n'écrit rien. */
    static #sequence = 0;

    /**
     * Les valeurs affichées au dernier rendu, par acteur : c'est d'elles que
     * partent la barre de vie et l'éclat d'une réserve qui vient de bouger.
     *
     * @type {Map<string, {hp: number, action?: number, mana?: number, zeal?: number}>}
     */
    static #shown = new Map();

    /** Le rendu regroupé, armé à la première demande. */
    static #debounced = null;

    /**
     * Indique si les cadres sont affichés — et non masqués par le bouton de la
     * poignée (réglage client, actif par défaut).
     *
     * @returns {boolean} True si les cadres doivent être rendus.
     */
    static enabled() {
        return game.settings.get(FqCardEngineModule.moduleName, CharacterFrames.SETTING) ?? true;
    }

    /**
     * Indique si les cadres affichent les scores de leur personnage (réglage
     * client, actif par défaut).
     *
     * @returns {boolean} True si les scores doivent être rendus.
     */
    static scoresEnabled() {
        return game.settings.get(FqCardEngineModule.moduleName, CharacterFrames.SCORES_SETTING) ?? true;
    }

    /**
     * Les acteurs que tiennent les barres de main de l'utilisateur, dans l'ordre
     * des barres et sans doublon : ce sont « ses » personnages, ceux qu'il joue.
     *
     * @returns {object[]} Les acteurs joués.
     */
    static playedActors() {
        const played = [];
        for (const bar of FqCardEngineModule.handBarList ?? []) {
            const actor = bar?.currentActor;
            if (actor && !bar._removed && !played.some(known => known.id === actor.id)) {
                played.push(actor);
            }
        }
        return played;
    }

    /**
     * Les héros de la partie en cours : les membres du GROUPE PRINCIPAL du monde
     * qui portent des réserves FQ. Un monde sans groupe principal ne dit rien de
     * la partie en cours : sont alors retenus les personnages de joueurs pourvus
     * d'une main FQ.
     *
     * @returns {object[]} Les héros, triés par nom.
     */
    static partyActors() {
        const members = ActorContext.primaryPartyIds();
        const heroes = members
            ? [...members].map(id => actorOf(id)).filter(actor => !!actor?.system?.fq)
            : actorsWithHand().filter(actor => actor.type === "character" && actor.hasPlayerOwner === true);
        return heroes
            .filter((actor, index, list) => list.findIndex(other => other.id === actor.id) === index)
            .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
    }

    /**
     * Ceux que le panneau affiche : d'abord les personnages que l'utilisateur
     * joue, en grand, puis ses alliés — les autres héros de la partie — en
     * compact.
     *
     * Le panneau est un outil de combat : il n'affiche personne tant qu'aucun
     * combat n'a démarré, et n'y retient que ceux qui combattent — le héros
     * resté hors du combat n'y a pas de cadre.
     *
     * Dans la disposition « main principale » (cf. `HandLayout`), une seule main
     * est posée devant : seul son personnage garde le grand cadre, en tête, et
     * les autres personnages joués passent en compact comme leurs mains passent
     * en miniature.
     *
     * @returns {{actor: object, mine: boolean}[]} Les cadres à rendre, dans l'ordre.
     */
    static roster() {
        const fighters = CombatView.fighters();
        if (!fighters) {
            return [];
        }
        const played = CharacterFrames.playedActors().filter(actor => fighters.has(actor.id));
        const allies = CharacterFrames.partyActors()
            .filter(actor => fighters.has(actor.id) && !played.some(mine => mine.id === actor.id));
        const focused = HandLayout.focused();
        const frontId = focused ? HandLayout.mainActorId() : null;
        const front = played.filter(actor => !focused || actor.id === frontId);
        const aside = played.filter(actor => !front.includes(actor));
        return [
            ...front.map(actor => ({actor, mine: true})),
            ...aside.map(actor => ({actor, mine: false})),
            ...allies.map(actor => ({actor, mine: false}))
        ];
    }

    /**
     * Les points de vie d'un acteur tels qu'un cadre les montre : valeur,
     * maximum (maximum temporaire compris), points temporaires, part restante et
     * palier de couleur.
     *
     * @param {object} [actor] - L'acteur lu.
     *
     * @returns {{value: number, max: number, temp: number, pct: number, level: string}} Ses points de vie.
     */
    static hitPoints(actor) {
        const hp = actor?.system?.attributes?.hp ?? {};
        const value = Math.max(0, Math.trunc(Number(hp.value)) || 0);
        const max = Math.max(0, Math.trunc(Number(hp.effectiveMax ?? hp.max)) || 0);
        const temp = Math.max(0, Math.trunc(Number(hp.temp)) || 0);
        const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
        const level = pct > 50 ? "high" : pct > 25 ? "mid" : "low";
        return {value, max, temp, pct, level};
    }

    /**
     * Les réserves FQ d'un acteur telles qu'un cadre les montre. Une réserve
     * sans maximum ni valeur — le mana d'un personnage qui n'en a pas — n'est
     * pas rendue.
     *
     * @param {object} [actor]    - L'acteur lu.
     * @param {object} [previous] - Les valeurs affichées au rendu précédent.
     *
     * @returns {object[]} Ses réserves.
     */
    static resources(actor, previous) {
        return reservesOf(actor).map(({key, icon, label, value, max}) => {
            const detailed = max > 0 && max <= CharacterFrames.PIP_LIMIT;
            const before = previous?.[key];
            return {
                key, icon, value, max,
                tooltip: `${game.i18n.localize(label)} : ${value} / ${max}`,
                empty: value === 0,
                pips: detailed ? Array.from({length: max}, (_, index) => ({on: index < value})) : null,
                pct: max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0,
                changed: before === undefined || before === value ? "" : (value > before ? "up" : "down")
            };
        });
    }

    /**
     * Les données d'un cadre : identité, points de vie, réserves, scores, tour
     * et état « à terre » de son acteur.
     *
     * Les scores — critique, esquive, et les bonus que l'acteur a — tiennent sur
     * une ligne du grand cadre ; un cadre compact n'a pas la place de les
     * écrire et les donne en infobulle. Le réglage `ShowFrameScores` retire
     * l'une et l'autre.
     *
     * @param {object}  actor                  - L'acteur du cadre.
     * @param {object}  [context]              - Ce qui entoure le cadre.
     * @param {boolean} [context.mine]         - True pour un personnage joué (grand cadre).
     * @param {?string} [context.turnActorId]  - L'acteur dont c'est le tour.
     * @param {object}  [context.previous]     - Les valeurs affichées au rendu précédent.
     *
     * @returns {object} Les données du gabarit.
     */
    static model(actor, {mine = false, turnActorId = null, previous = undefined} = {}) {
        const hp = CharacterFrames.hitPoints(actor);
        const fallen = downState(actor);
        const turn = turnActorId !== null && turnActorId === actor.id;
        const marks = count => Array.from({length: DEATH_SAVE_COUNT}, (_, index) => ({on: index < count}));
        const scored = CharacterFrames.scoresEnabled();
        return {
            id: actor.id,
            name: actor.name ?? "",
            img: actor.img ?? "",
            color: HandBoard.actorColor(actor),
            mine,
            turn,
            tag: turn && mine && !fallen ? game.i18n.localize("FQCARDENGINE.FrameYourTurn") : "",
            down: !!fallen,
            dead: fallen?.dead === true,
            fallTitle: fallen
                ? game.i18n.localize(fallen.dead ? "FQCARDENGINE.HandDeadTitle" : "FQCARDENGINE.HandDownTitle")
                : "",
            saves: fallen?.saves
                ? {
                    success: marks(fallen.saves.success),
                    failure: marks(fallen.saves.failure),
                    label: game.i18n.format("FQCARDENGINE.HandDeathSaves", {
                        success: fallen.saves.success, failure: fallen.saves.failure, total: DEATH_SAVE_COUNT
                    })
                }
                : null,
            hp: {...hp, from: previous?.hp ?? hp.pct},
            resources: CharacterFrames.resources(actor, previous),
            scores: scored && mine ? shownScoresOf(actor) : [],
            scoresTip: scored && !mine ? scoresSummary(actor) : ""
        };
    }

    /**
     * Les données de tous les cadres du panneau, dans leur ordre d'affichage.
     *
     * @returns {object[]} Les cadres.
     */
    static frames() {
        const turnActorId = CombatView.turnActorId();
        return CharacterFrames.roster().map(({actor, mine}) => CharacterFrames.model(actor, {
            mine, turnActorId, previous: CharacterFrames.#shown.get(actor.id)
        }));
    }

    /**
     * Indique si le panneau affiche cet acteur — donc si un changement qui le
     * touche demande un nouveau rendu.
     *
     * @param {object} [actor] - L'acteur considéré.
     *
     * @returns {boolean} True s'il a un cadre.
     */
    static shows(actor) {
        return !!actor?.id && CharacterFrames.#shown.has(actor.id);
    }

    /**
     * Borne une position pour que le panneau reste attrapable : jamais au-delà
     * du bord haut ou gauche, et toujours assez visible à droite et en bas pour
     * que sa poignée se laisse saisir.
     *
     * @param {{x: number, y: number}}          position - La position voulue.
     * @param {{width: number, height: number}} viewport - La fenêtre.
     *
     * @returns {{x: number, y: number}} La position retenue.
     */
    static clampPosition(position, viewport) {
        const bound = (value, limit) => Math.max(0, Math.min(Math.round(Number(value) || 0), Math.max(0, limit)));
        return {
            x: bound(position?.x, (Number(viewport?.width) || 0) - CharacterFrames.KEEP_VISIBLE.x),
            y: bound(position?.y, (Number(viewport?.height) || 0) - CharacterFrames.KEEP_VISIBLE.y)
        };
    }

    /**
     * Pose le panneau à une position, bornée à la fenêtre.
     *
     * @param {HTMLElement}            root     - Le panneau.
     * @param {{x: number, y: number}} position - La position voulue.
     *
     * @returns {{x: number, y: number}} La position retenue.
     */
    static place(root, position) {
        const placed = CharacterFrames.clampPosition(position, {width: window.innerWidth, height: window.innerHeight});
        root.style.left = `${placed.x}px`;
        root.style.top = `${placed.y}px`;
        return placed;
    }

    /**
     * La position gardée par les réglages du joueur.
     *
     * @returns {{x: number, y: number}} La position.
     */
    static storedPosition() {
        const read = key => game.settings.get(FqCardEngineModule.moduleName, CharacterFrames.POSITION_SETTINGS[key]);
        return {x: read("x") ?? 120, y: read("y") ?? 64};
    }

    /**
     * Le panneau, s'il est dans la page.
     *
     * @returns {?HTMLElement} Le panneau, ou null.
     */
    static root() {
        return document.getElementById(ROOT_ID);
    }

    /**
     * Met le panneau dans la page : sa poignée, le bouton qui masque les
     * cadres, leur liste, et sa position gardée. Ancré dans `#interface`, comme
     * la pile des barres de main, pour que ses coordonnées soient celles de
     * l'écran. Sans effet s'il y est déjà.
     *
     * @returns {HTMLElement} Le panneau.
     */
    static mount() {
        const existing = CharacterFrames.root();
        if (existing) {
            return existing;
        }
        const root = document.createElement("section");
        root.id = ROOT_ID;
        root.className = "fq-frames fq-frames--empty";

        const grip = document.createElement("div");
        grip.className = "fq-frames-grip";
        grip.title = game.i18n.localize("FQCARDENGINE.Move");
        for (let i = 0; i < 3; i++) {
            const pip = document.createElement("span");
            pip.className = "fq-move-pip";
            grip.appendChild(pip);
        }
        grip.addEventListener("pointerdown", event => CharacterFrames.startDrag(event, root));

        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "fq-frames-toggle";
        toggle.innerHTML = TOGGLE_ICON;
        toggle.addEventListener("click", () => {
            CharacterFrames.toggle()
                .catch(e => console.error("fq-card-engine | Cadres de personnage impossibles à basculer", e));
        });

        const bar = document.createElement("div");
        bar.className = "fq-frames-bar";
        bar.append(grip, toggle);

        const list = document.createElement("div");
        list.className = "fq-frames-list";

        root.append(bar, list);
        (document.getElementById("interface") ?? document.body).appendChild(root);
        CharacterFrames.place(root, CharacterFrames.storedPosition());
        return root;
    }

    /**
     * Retire le panneau de la page et oublie ce qu'il affichait.
     *
     * @returns {void}
     */
    static unmount() {
        CharacterFrames.#sequence++;
        CharacterFrames.#shown.clear();
        CharacterFrames.root()?.remove();
    }

    /**
     * Commence le déplacement du panneau par sa poignée : il suit le pointeur,
     * et sa position est gardée dans les réglages du joueur quand il est lâché.
     *
     * @param {PointerEvent} event - L'appui sur la poignée.
     * @param {HTMLElement}  root  - Le panneau.
     *
     * @returns {void}
     */
    static startDrag(event, root) {
        event.preventDefault();
        const grab = {x: event.clientX - root.offsetLeft, y: event.clientY - root.offsetTop};
        let placed = {x: root.offsetLeft, y: root.offsetTop};
        root.classList.add("fq-frames--dragging");

        const move = moved => {
            placed = CharacterFrames.place(root, {x: moved.clientX - grab.x, y: moved.clientY - grab.y});
        };
        const stop = () => {
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerup", stop);
            root.classList.remove("fq-frames--dragging");
            game.settings.set(FqCardEngineModule.moduleName, CharacterFrames.POSITION_SETTINGS.x, placed.x);
            game.settings.set(FqCardEngineModule.moduleName, CharacterFrames.POSITION_SETTINGS.y, placed.y);
        };
        document.addEventListener("pointermove", move);
        document.addEventListener("pointerup", stop);
    }

    /**
     * Met le panneau dans la page et le rend, cadres affichés ou masqués selon
     * le choix du joueur.
     *
     * @returns {Promise<void>}
     */
    static async refresh() {
        CharacterFrames.mount();
        await CharacterFrames.render();
    }

    /**
     * Masque les cadres s'ils sont affichés, les rend s'ils sont masqués, et
     * garde ce choix pour le joueur. C'est ce que fait le bouton de la poignée.
     *
     * @returns {Promise<void>}
     */
    static async toggle() {
        await game.settings.set(FqCardEngineModule.moduleName, CharacterFrames.SETTING, !CharacterFrames.enabled());
        await CharacterFrames.refresh();
    }

    /**
     * Marque le panneau masqué ou affiché (`fq-frames--folded`) et accorde le
     * bouton de la poignée : son infobulle dit ce que fera le prochain clic.
     *
     * @param {HTMLElement} root   - Le panneau.
     * @param {boolean}     folded - True si les cadres sont masqués.
     *
     * @returns {void}
     */
    static markFolded(root, folded) {
        root.classList.toggle("fq-frames--folded", folded);
        const toggle = root.querySelector(".fq-frames-toggle");
        if (toggle) {
            toggle.title = game.i18n.localize(
                folded ? "FQCARDENGINE.CharacterFramesShow" : "FQCARDENGINE.CharacterFramesHide"
            );
            toggle.setAttribute("aria-pressed", String(folded));
        }
    }

    /**
     * Rend les cadres dans le panneau. Sans effet si le panneau n'est pas dans
     * la page. Un rendu rattrapé par un plus récent n'écrit rien : le gabarit
     * est rendu de façon asynchrone, et seul le dernier état compte.
     *
     * Cadres masqués par le joueur, le gabarit n'est pas rendu et la liste est
     * vide : il ne reste que la poignée et son bouton. Le panneau sait encore
     * qui il afficherait — il s'efface s'il n'a personne à montrer, et un
     * retour à l'affichage ne fait rien clignoter.
     *
     * @returns {Promise<void>}
     */
    static async render() {
        const root = CharacterFrames.root();
        if (!root) {
            return;
        }
        const sequence = ++CharacterFrames.#sequence;
        const folded = !CharacterFrames.enabled();
        CharacterFrames.markFolded(root, folded);
        const frames = CharacterFrames.frames();
        const html = frames.length > 0 && !folded
            ? await foundry.applications.handlebars.renderTemplate(TEMPLATE, {frames})
            : "";
        if (sequence !== CharacterFrames.#sequence || !root.isConnected) {
            return;
        }
        const list = root.querySelector(".fq-frames-list");
        list.innerHTML = html;
        root.classList.toggle("fq-frames--empty", frames.length === 0);

        CharacterFrames.#shown = new Map(frames.map(frame => [frame.id, {
            hp: frame.hp.pct,
            ...Object.fromEntries(frame.resources.map(reserve => [reserve.key, reserve.value]))
        }]));
        CharacterFrames.settleBars(list);
        // Les cadres viennent d'être refaits : l'aperçu de coût de la carte
        // survolée y est reposé.
        CostPreview.paint();
    }

    /**
     * Fait glisser chaque barre de vie de sa longueur précédente à la nouvelle.
     * Le gabarit la rend à son ancienne longueur ; la nouvelle est posée une
     * fois la mise en page faite, pour que la transition CSS ait un départ.
     *
     * @param {HTMLElement} list - La liste des cadres.
     *
     * @returns {void}
     */
    static settleBars(list) {
        for (const fill of list.querySelectorAll("[data-frame-pct]")) {
            // Lecture qui force la mise en page : sans elle le navigateur ne
            // verrait que la longueur finale, et rien ne glisserait.
            void fill.offsetWidth;
            fill.style.width = `${fill.dataset.framePct}%`;
        }
    }

    /**
     * Demande un rendu, regroupé : un seul jeu de carte change plusieurs
     * réserves et pose plusieurs effets d'affilée.
     *
     * @returns {void}
     */
    static requestRender() {
        if (!CharacterFrames.#debounced) {
            CharacterFrames.#debounced = foundry.utils.debounce(() => {
                CharacterFrames.render()
                    .catch(e => console.error("fq-card-engine | Rendu des cadres de personnage impossible", e));
            }, 60);
        }
        CharacterFrames.#debounced();
    }

    /**
     * Un acteur a changé : le panneau se rend à nouveau s'il l'affiche, ou si le
     * changement peut en modifier la liste — ses droits, ou les membres d'un
     * groupe.
     *
     * @param {object} [actor]  - L'acteur mis à jour.
     * @param {object} [change] - Ce qui a changé.
     *
     * @returns {void}
     */
    static onActorUpdated(actor, change) {
        if (CharacterFrames.shows(actor) || change?.ownership !== undefined || change?.system?.members !== undefined) {
            CharacterFrames.requestRender();
        }
    }

    /**
     * Un effet actif est posé, modifié ou retiré : le panneau se rend à nouveau
     * s'il affiche l'acteur touché — le statut « mort », un maximum de réserve
     * abaissé lui viennent d'effets, qui ne déclenchent aucun `updateActor`.
     *
     * @param {object} [effect] - L'effet actif.
     *
     * @returns {void}
     */
    static onEffectChanged(effect) {
        const parent = effect?.parent;
        const actor = parent?.documentName === "Actor" ? parent : parent?.parent;
        if (CharacterFrames.shows(actor)) {
            CharacterFrames.requestRender();
        }
    }
}
