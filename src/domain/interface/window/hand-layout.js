/**
 * Disposition « main principale » : au lieu d'empiler une barre par personnage,
 * UNE main est posée devant — en grand, au-dessus des macros, à droite de la
 * liste des joueurs — et les autres se rangent en miniature au-dessus de cette
 * liste, qui retrouve ainsi sa taille d'origine.
 *
 * La main principale est celle que la pile de barres mettait déjà tout en bas
 * (cf. `sortHandBars`) : en combat, celle du personnage dont le tour est le plus
 * proche. Un clic sur une miniature la fait passer devant, jusqu'au prochain
 * changement de tour ; ce choix est retenu par joueur dans le stockage local du
 * navigateur, et survit donc à un rechargement de la page.
 *
 * Une main principale trop large pour la place que l'écran lui laisse resserre
 * ses cartes (cf. {@link HandLayout.fitMain}) au lieu de sortir de l'écran.
 *
 * Ce module ne fait que DÉSIGNER et MARQUER les barres (classes, variables CSS)
 * et mesurer la liste des joueurs ; tout le dessin vit dans
 * `styles/card-engine/hand-layout.css`.
 */
export default class HandLayout {
    /** Nom du réglage client qui choisit la disposition. */
    static SETTING = "HandLayout";

    /** Valeur du réglage : une main devant, les autres en miniature. */
    static FOCUS = "focus";

    /** Valeur du réglage : une barre par main, empilées. */
    static STACK = "stack";

    /** Nom du réglage client, hors du menu, qui retient la main passée devant au clic. */
    static PICK_SETTING = "MainHandPick";

    /** Hook émis quand la main principale change de barre ou d'acteur. */
    static MAIN_CHANGED_HOOK = "fq-card-engine.mainHandChanged";

    /** Échelle des cartes d'une miniature, relative à une carte de taille 1. */
    static MINI_SCALE = 0.38;

    /** Largeur d'une carte à l'échelle 1, en pixels (cf. `--fq-card-w`). */
    static CARD_WIDTH = 94;

    /** Largeur que les cartes d'une miniature ne dépassent jamais, en pixels. */
    static MINI_STRIP = 214;

    /** Part d'une carte laissée visible par sa voisine de droite (cf. `card.css`). */
    static CARD_PITCH = 0.76;

    /**
     * Part d'une carte que sa voisine de droite laisse visible quand la main
     * principale est resserrée au plus fort : ses pastilles de coût et le début
     * de son illustration. En deçà, la main déborde et glisse sous la souris.
     */
    static MAIN_MIN_PITCH = 0.4;

    /**
     * Marge gardée entre la dernière carte d'une main et le bord droit de ce
     * qui se voit, en pixels : elle y reste entière, agrandie au survol comprise.
     */
    static RIGHT_MARGIN = 44;

    /** Éventail d'une miniature : bien plus plat que celui d'une main en grand. */
    static MINI_FAN = Object.freeze({tilt: 3, lift: 4});

    /** L'indice de la barre que l'utilisateur a fait passer devant, s'il y en a une. */
    static #pickedId = null;

    /** L'acteur dont c'était le tour à la dernière mise en place. */
    static #turnActorId = null;

    /** Ce que le dernier hook a annoncé : « indice de barre : id d'acteur ». */
    static #announced = null;

    /** True une fois le choix retenu relu dans le stockage local. */
    static #recalled = false;

    /**
     * Indique si la disposition « main principale » est celle du joueur.
     *
     * @returns {boolean} True si elle est active.
     */
    static focused() {
        return game.settings.get(FqCardEngineModule.moduleName, HandLayout.SETTING) === HandLayout.FOCUS;
    }

    /**
     * Les barres affichées, dans l'ordre où la pile les range : de haut en bas.
     * Une barre masquée par le compte de barres visibles (`fq-hand--off`) ou pas
     * encore rendue n'en fait pas partie.
     *
     * @returns {object[]} Les barres affichées.
     */
    static visibleBars() {
        const stack = document.getElementById("fq-card-engine-hands-container");
        const order = stack ? Array.from(stack.children) : [];
        return (FqCardEngineModule.handBarList ?? [])
            .filter(bar => bar?.html?.[0] && !bar._removed && !bar.html[0].classList.contains("fq-hand--off"))
            .sort((a, b) => order.indexOf(a.html[0]) - order.indexOf(b.html[0]));
    }

    /**
     * L'identifiant de l'acteur dont c'est le tour, dans un combat démarré.
     *
     * @returns {?string} L'identifiant, ou null hors combat.
     */
    static turnActorId() {
        const combat = game.combat;
        return combat?.started ? (combat.combatant?.actor?.id ?? null) : null;
    }

    /**
     * La barre posée devant : celle que l'utilisateur a choisie si elle est
     * encore affichée, sinon la dernière de la pile — la plus proche de son
     * tour en combat.
     *
     * @param {object[]} [bars] - Les barres affichées, de haut en bas.
     *
     * @returns {?object} La barre principale, ou null sans barre affichée.
     */
    static mainBar(bars = HandLayout.visibleBars()) {
        return bars.find(bar => bar.id === HandLayout.#pickedId) ?? bars.at(-1) ?? null;
    }

    /**
     * L'identifiant de l'acteur de la main principale — celui que les cadres de
     * personnage montrent en grand. Nul quand les barres sont empilées : aucune
     * main n'y passe devant les autres.
     *
     * @returns {?string} L'identifiant, ou null.
     */
    static mainActorId() {
        return HandLayout.focused() ? (HandLayout.mainBar()?.currentActor?.id ?? null) : null;
    }

    /**
     * Indique si une barre est rangée en miniature.
     *
     * @param {object} [bar] - La barre considérée.
     *
     * @returns {boolean} True si elle est en miniature.
     */
    static isMini(bar) {
        return bar?.html?.[0]?.classList.contains("fq-hand--mini") === true;
    }

    /**
     * Fait passer une barre devant. Le choix tient jusqu'au prochain changement
     * de tour, qui rend la main à la pile, et il est retenu d'un rechargement
     * de la page à l'autre.
     *
     * @param {object} bar - La barre choisie.
     *
     * @returns {void}
     */
    static pick(bar) {
        HandLayout.#pickedId = bar?.id ?? null;
        HandLayout.apply();
        HandLayout.#remember();
    }

    /**
     * Oublie le choix de l'utilisateur quand le tour change de mains : la main
     * principale redevient celle que le combat désigne.
     *
     * @returns {void}
     */
    static followTurn() {
        const actorId = HandLayout.turnActorId();
        if (actorId !== HandLayout.#turnActorId) {
            HandLayout.#turnActorId = actorId;
            HandLayout.#forget();
        }
    }

    /**
     * Oublie la main que l'utilisateur avait fait passer devant, jusque dans le
     * stockage local. Sans choix en cours, rien n'est écrit.
     *
     * @returns {void}
     */
    static #forget() {
        if (HandLayout.#pickedId !== null) {
            HandLayout.#pickedId = null;
            HandLayout.#remember();
        }
    }

    /**
     * Écrit le choix de l'utilisateur dans le stockage local du navigateur (un
     * réglage client) : la barre passée devant, le tour pendant lequel elle
     * l'a été — le choix ne vaut que pour lui — et le monde, ce stockage étant
     * commun à tous les mondes ouverts dans ce navigateur.
     *
     * @returns {void}
     */
    static #remember() {
        const pick = HandLayout.#pickedId === null
            ? {}
            : {world: game.world?.id ?? null, bar: HandLayout.#pickedId, turn: HandLayout.#turnActorId};
        game.settings.set(FqCardEngineModule.moduleName, HandLayout.PICK_SETTING, pick);
    }

    /**
     * Relit, une seule fois, le choix retenu avant le rechargement de la page :
     * la barre repasse devant comme si la session ne s'était pas interrompue.
     * {@link HandLayout.followTurn} l'oubliera aussitôt si le tour a changé de
     * mains entre-temps. Un choix fait dans un autre monde est ignoré.
     *
     * @returns {void}
     */
    static #recall() {
        if (HandLayout.#recalled) {
            return;
        }
        HandLayout.#recalled = true;
        const stored = game.settings.get(FqCardEngineModule.moduleName, HandLayout.PICK_SETTING);
        if (!Number.isInteger(stored?.bar) || stored.world !== (game.world?.id ?? null)) {
            return;
        }
        HandLayout.#pickedId = stored.bar;
        HandLayout.#turnActorId = stored.turn ?? null;
    }

    /**
     * La marge négative qui sépare deux cartes d'une miniature : le recouvrement
     * ordinaire tant que la main tient dans {@link HandLayout.MINI_STRIP}, puis
     * un recouvrement plus serré, pour qu'une main fournie ne s'allonge pas.
     *
     * @param {number} count - Le nombre de cartes de la main.
     *
     * @returns {number} La marge gauche d'une carte, en pixels (négative).
     */
    static miniGap(count) {
        const width = HandLayout.CARD_WIDTH * HandLayout.MINI_SCALE;
        const pitch = Math.min(
            width * HandLayout.CARD_PITCH,
            (HandLayout.MINI_STRIP - width) / Math.max(1, count - 1)
        );
        return Math.round((pitch - width) * 10) / 10;
    }

    /**
     * La marge négative qui sépare deux cartes de la main principale quand
     * elle ne tient pas dans sa place : juste assez de recouvrement pour y
     * tenir, sans jamais montrer moins de {@link HandLayout.MAIN_MIN_PITCH}
     * d'une carte. Arrondie vers le bas : la main tient toujours, au dixième
     * de pixel près, dans la place donnée.
     *
     * @param {number} count     - Le nombre de cartes de la main.
     * @param {number} room      - La place offerte aux cartes, en pixels.
     * @param {number} [scale=1] - L'échelle des cartes (cf. `--fq-scale`).
     *
     * @returns {?number} La marge gauche d'une carte, en pixels (négative), ou
     *     null quand le recouvrement ordinaire suffit.
     */
    static mainGap(count, room, scale = 1) {
        const width = HandLayout.CARD_WIDTH * scale;
        if (count < 2 || !(room > 0) || !(width > 0)) {
            return null;
        }
        const fitting = (room - width) / (count - 1);
        if (fitting >= width * HandLayout.CARD_PITCH) {
            return null;
        }
        const pitch = Math.max(width * HandLayout.MAIN_MIN_PITCH, fitting);
        return Math.floor((pitch - width) * 10) / 10;
    }

    /**
     * Resserre les cartes de la main principale quand elle est trop large pour
     * sa place (`--fq-main-gap`, lu par `hand-layout.css`), et rend aux autres
     * mains leur recouvrement ordinaire. Sa place va du bord gauche de ses
     * cartes au bord droit de l'écran, marge de survol déduite ; le curseur de
     * largeur, quand il borne la pile, la réduit d'autant : la main se resserre
     * d'abord, et n'est tronquée que si cela ne suffit pas.
     *
     * Une main repliée n'a rien à mesurer : son recouvrement reste ce qu'il
     * était, et sera recalculé quand elle reparaîtra.
     *
     * @param {?number} [cap] - La largeur que le curseur de largeur laisse à la
     *     pile, en pixels ; null quand il ne borne rien.
     *
     * @returns {void}
     */
    static fitMain(cap = null) {
        const container = document.getElementById("fq-card-engine-container");
        if (!container) {
            return;
        }
        const zone = HandLayout.focused() ? container.querySelector(".fq-hand--main .fq-card-zone") : null;
        for (const other of container.querySelectorAll(".fq-card-zone")) {
            if (other !== zone) {
                other.style.removeProperty("--fq-main-gap");
            }
        }
        const panel = zone?.closest(".fq-hand-panel");
        const box = panel?.getBoundingClientRect();
        if (!box?.width) {
            return;
        }
        // Les cartes commencent en retrait du panel : de sa marge intérieure,
        // puis de celle de la zone de cartes.
        const pads = [getComputedStyle(panel), getComputedStyle(zone)];
        const inset = pads.reduce((sum, style) => sum + (parseFloat(style.paddingLeft) || 0), 0);
        const outset = pads.reduce((sum, style) => sum + (parseFloat(style.paddingRight) || 0), 0);
        const screen = window.innerWidth - HandLayout.RIGHT_MARGIN - box.left - inset;
        const room = cap === null ? screen : Math.min(screen, cap - inset - outset);
        const scale = parseFloat(container.style.getPropertyValue("--fq-scale")) || 1;
        const gap = HandLayout.mainGap(zone.querySelectorAll(".fq-card, .fq-card-engine-card").length, room, scale);
        if (gap === null) {
            zone.style.removeProperty("--fq-main-gap");
        } else {
            zone.style.setProperty("--fq-main-gap", `${gap}px`);
        }
    }

    /**
     * Met la disposition en place : marque le corps de page et le conteneur,
     * désigne la main principale et les miniatures, range ces dernières du bas
     * vers le haut, puis mesure la liste des joueurs. Les barres empilées
     * perdent toutes ces marques.
     *
     * Une barre qui change de taille voit ses cartes réajustées : l'éventail et
     * la taille des descriptions dépendent de l'échelle.
     *
     * @returns {void}
     */
    static apply() {
        HandLayout.#recall();
        const container = document.getElementById("fq-card-engine-container");
        const focused = HandLayout.focused();
        document.body?.classList.toggle("fq-hand-focus", focused);
        container?.classList.toggle("fq-layout-focus", focused);
        container?.style.setProperty("--fq-mini-scale", String(HandLayout.MINI_SCALE));
        container?.style.setProperty("--fq-mini-strip", `${HandLayout.MINI_STRIP}px`);
        if (!focused) {
            container?.classList.remove("fq-tools-open");
        }

        if (focused) {
            HandLayout.followTurn();
        }
        const bars = HandLayout.visibleBars();
        const main = focused ? HandLayout.mainBar(bars) : null;
        const turnActorId = focused ? HandLayout.turnActorId() : null;
        const resized = [];
        let rank = 0;

        // Du bas de la pile vers le haut : la miniature du personnage le plus
        // proche de son tour se range au plus près de la liste des joueurs.
        for (const bar of [...bars].reverse()) {
            const root = bar.html[0];
            const mini = focused && bar !== main;
            if (root.classList.contains("fq-hand--mini") !== mini) {
                resized.push(bar);
            }
            root.classList.toggle("fq-hand--main", focused && bar === main);
            root.classList.toggle("fq-hand--mini", mini);
            root.classList.toggle("fq-hand--turn",
                !!turnActorId && bar.currentActor?.id === turnActorId);
            if (mini) {
                root.style.setProperty("--fq-mini-rank", String(rank++));
            } else {
                root.style.removeProperty("--fq-mini-rank");
            }
        }

        // Une barre masquée ne tient aucun rôle : elle le reprendra en reparaissant.
        for (const bar of FqCardEngineModule.handBarList ?? []) {
            const root = bar?.html?.[0];
            if (root && !bars.includes(bar)) {
                root.classList.remove("fq-hand--main", "fq-hand--mini", "fq-hand--turn");
                root.style.removeProperty("--fq-mini-rank");
            }
        }

        HandLayout.measure();
        if (resized.length) {
            FqCardEngineModule.applyFan?.();
            for (const bar of resized) {
                bar.refitCardDescriptions?.();
            }
            FqCardEngineModule.updateViewport?.();
        }
        HandLayout.announce(main);
    }

    /**
     * Mesure la liste des joueurs de Foundry et pose ses bords sur le conteneur
     * (`--fq-anchor-left`, `--fq-anchor-right`, `--fq-anchor-top`) : la main
     * principale se place à sa droite, les miniatures au-dessus d'elle.
     *
     * Mesure aussi la plaque de boutons de la main principale (`--fq-tools-w`) :
     * elle est ancrée au bord droit de la barre, et la rangée des plaques de
     * nom et de réserves lui garde cette place pour ne jamais passer dessous.
     *
     * Sans rien à mesurer, les variables sont retirées et le CSS retombe sur
     * ses valeurs par défaut.
     *
     * @returns {void}
     */
    static measure() {
        const container = document.getElementById("fq-card-engine-container");
        if (!container) {
            return;
        }
        const focused = HandLayout.focused();
        const rect = focused ? document.getElementById("players")?.getBoundingClientRect?.() : null;
        const listed = !!rect?.width;
        const tools = focused
            ? (container.querySelector(".fq-hand--main .fq-hand-sidebar")?.offsetWidth ?? 0)
            : 0;
        const anchors = {
            "--fq-anchor-left": listed ? Math.round(rect.left) : null,
            "--fq-anchor-right": listed ? Math.round(rect.right) : null,
            "--fq-anchor-top": listed ? Math.round(window.innerHeight - rect.top) : null,
            "--fq-tools-w": tools > 0 ? Math.ceil(tools) : null
        };

        let moved = false;
        for (const [name, value] of Object.entries(anchors)) {
            const next = value === null ? "" : `${value}px`;
            if (container.style.getPropertyValue(name) !== next) {
                moved = true;
                if (next) {
                    container.style.setProperty(name, next);
                } else {
                    container.style.removeProperty(name);
                }
            }
        }
        // La main principale vient de changer de bord gauche : la place que
        // l'écran lui laisse en largeur n'est plus la même.
        if (moved) {
            FqCardEngineModule.updateViewport?.();
        }
    }

    /**
     * Annonce au reste du module que la main principale a changé — de barre ou
     * d'acteur. Les cadres de personnage s'y abonnent pour montrer en grand le
     * personnage de la main posée devant. Muette tant que rien n'a changé.
     *
     * @param {?object} main - La barre principale, ou null.
     *
     * @returns {void}
     */
    static announce(main) {
        const state = main ? `${main.id}:${main.currentActor?.id ?? ""}` : "";
        if (state === HandLayout.#announced) {
            return;
        }
        HandLayout.#announced = state;
        Hooks.callAll(HandLayout.MAIN_CHANGED_HOOK, main);
    }

    /**
     * Ouvre ou referme les outils de la barre de mains (taille, largeur, nombre
     * de mains), repliés derrière le bouton « ⋯ » de la main principale.
     *
     * @returns {void}
     */
    static toggleTools() {
        document.getElementById("fq-card-engine-container")?.classList.toggle("fq-tools-open");
        FqCardEngineModule.updateViewport?.();
    }

    /**
     * Le joueur vient de changer de disposition : tout se remet en place, et
     * chaque barre retrouve la taille de ses cartes.
     *
     * @returns {void}
     */
    static onSettingChanged() {
        HandLayout.#forget();
        HandLayout.apply();
        for (const bar of FqCardEngineModule.handBarList ?? []) {
            bar.refitCardDescriptions?.();
        }
        FqCardEngineModule.updateSize?.();
    }

    /**
     * Remet le module à zéro : choix de l'utilisateur, tour suivi, dernière
     * annonce et relecture du choix retenu. Sert aux tests, qui partagent
     * l'état statique de la classe.
     *
     * @returns {void}
     */
    static reset() {
        HandLayout.#pickedId = null;
        HandLayout.#turnActorId = null;
        HandLayout.#announced = null;
        HandLayout.#recalled = false;
    }
}
