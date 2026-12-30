import HandBoard from "./hand-board.js";
import HandLayout from "./hand-layout.js";
import ActorContext from "../../actor-context.js";
import CombatView from "../../combat-view.js";
import {actorOf} from "../../trading/card-stacks.js";

/**
 * Les combats dont les barres ont déjà été pourvues sur ce client (cf.
 * `provideCombatBars`). Tenu par le document lui-même : rien à oublier quand
 * un combat est supprimé.
 *
 * @type {WeakSet<object>}
 */
const providedCombats = new WeakSet();

/**
 * Range les barres affichées dans l'ordre que le combat leur donne (cf.
 * `handBarRank`), en animant celles qui changent de place (technique FLIP).
 * Ne touche à rien quand l'ordre affiché est déjà le bon.
 *
 * @param {HTMLElement} container - Le conteneur des barres de main.
 *
 * @returns {void}
 */
function reorderHandBars(container) {
    const bars = FqCardEngineModule.handBarList
        .filter(bar => bar?.html?.[0]?.parentElement === container
            && !bar.html[0].classList.contains("fq-hand--off"));
    if (bars.length < 2) return;

    const ranked = [...bars].sort(function (a, b) {
        const ka = FqCardEngineModule.handBarRank(a);
        const kb = FqCardEngineModule.handBarRank(b);
        return (ka.tier - kb.tier) || (ka.order - kb.order) || (a.id - b.id);
    });
    const target = ranked.map(bar => bar.html[0]);
    const shown = Array.from(container.children).filter(el => target.includes(el));
    if (shown.length === target.length && shown.every((el, i) => el === target[i])) return;

    const before = target.map(el => [el, el.getBoundingClientRect().top]);
    target.forEach(el => container.appendChild(el));

    for (const [el, top] of before) {
        const delta = top - el.getBoundingClientRect().top;
        if (!delta) continue;
        el.classList.remove("fq-hand--shifting");
        el.style.transform = `translateY(${delta}px)`;
        // Reflow forcé : sans lui le navigateur fondrait les deux écritures de
        // `transform` en une seule et la barre sauterait à sa place.
        void el.offsetHeight;
        el.classList.add("fq-hand--shifting");
        el.style.transform = "";
        el.addEventListener("transitionend", function () {
            el.classList.remove("fq-hand--shifting");
        }, {once: true});
    }
}

/**
 * Gestion des barres de main : ajustement du nombre de barres, synchronisation
 * (MJ) des mains des joueurs, et redraw/restore. Extrait de la façade
 * `FqCardEngineModule` ; réassemblé par spread dans `init-engine.js`.
 */
export default {
    /**
     * Ajuste le nombre de barres de main affichées pour correspondre à `value`
     * (plafonné à `handMax`) : ajoute ou retire des instances `HandBoard`.
     *
     * Le multi-barres n'est plus réservé au MJ : un joueur qui possède plusieurs
     * personnages pourvus d'une main FQ les joue de front, une barre par
     * personnage, et chacune prélève les ressources du sien.
     *
     * @param {number} value - Le nombre de barres souhaité (nouvelle valeur du réglage).
     *
     * @returns {void}
     */
    updateHandCount: function (value) { // value is the new value of the setting
        if (value > FqCardEngineModule.handMax) {
            value = FqCardEngineModule.handMax;
        }
        //add more
        if (value == FqCardEngineModule.handBarList.length) {
            //do nothing
        } else if (value > FqCardEngineModule.handBarList.length) {
            let more = value - FqCardEngineModule.handBarList.length;
            for (let i = 0; i < more; i++) {
                // Le constructeur de HandBoard inscrit lui-même la barre dans
                // handBarList : c'est la seule source d'enregistrement. La
                // réinscrire ici la compterait deux fois, et le passage suivant
                // supprimerait la barre qui vient d'être créée.
                new HandBoard(FqCardEngineModule.handBarList.length);
            }
        } else {//remove some may need additional cleanup
            let less = FqCardEngineModule.handBarList.length - value;
            for (let i = 0; i < less; i++) {
                FqCardEngineModule.handBarList.pop().remove();
            }
            // Les barres retirées tenaient peut-être des personnages : celles
            // qui restent sans acteur les recueillent, au lieu de rester vides
            // à côté d'un personnage désormais sans barre.
            for (const bar of FqCardEngineModule.handBarList) {
                if (!bar.currentActor) {
                    bar.restore?.();
                }
            }
        }
        // Fixer le nombre de barres DÉFINIES est un geste délibéré : on repart
        // d'un affichage complet, la barre qui vient d'être créée comprise. Les
        // boutons + et − de la barre d'outils, eux, ne touchent qu'à l'affichage
        // (cf. `showMoreHandBars` / `showFewerHandBars`).
        game.settings.set(FqCardEngineModule.moduleName, "HandVisibleCount", 0);
        FqCardEngineModule.sortHandBars();
    },
    /**
     * Donne à un JOUEUR autant de barres de main qu'il possède de personnages
     * dans le groupe principal — tous ses personnages jouables, dans un monde
     * qui n'en désigne aucun (cf. `ActorContext.adoptableActors`) —, plafonné à
     * `handMax` : celui qui en mène trois trouve trois
     * barres, sans avoir à cliquer + ni à choisir un personnage sur chacune. Les
     * barres créées adoptent d'elles-mêmes, en naissant, un personnage que nulle
     * autre ne tient (cf. `HandBoard.adoptableActor`).
     *
     * Ce qui compte est qu'aucun de ces personnages ne reste SANS barre : une
     * barre où le joueur a choisi un autre personnage — un héros d'une partie
     * passée, qu'il possède encore — est la sienne, et ne compte pas parmi
     * celles qui peuvent en recueillir un. Il en est donc créé autant qu'il
     * reste de personnages sans barre, les barres vides déduites.
     *
     * N'en RETIRE jamais, droits limités ou non : une barre de plus que de
     * personnages est un choix du joueur — une seconde barre du même
     * personnage, une barre d'avance —, qu'il a fait avec le bouton +, et un
     * personnage perdu laisse sa barre vide plutôt que de la faire disparaître
     * sous sa main.
     *
     * Sans effet pour le MJ : il possède tous les personnages du monde, et ses
     * barres se désignent par le dialogue de choix, et se pourvoient au début
     * d'un combat (cf. {@link ensureCombatBars}).
     *
     * @returns {number} Le nombre de barres ajoutées (0 si rien ne manquait).
     */
    ensurePlayableBars: function () {
        if (game.user?.isGM) {
            return 0;
        }
        const held = new Set();
        let free = 0;
        for (const bar of FqCardEngineModule.handBarList) {
            // Une barre encore en train de naître n'a pas restauré son acteur :
            // c'est ce qu'elle a mémorisé qui dit ce qu'elle tiendra.
            const actor = bar?.currentActor ?? actorOf(bar?.getStoredActorID?.());
            if (ActorContext.isPlayable(actor)) {
                held.add(actor.id);
            } else {
                free++;
            }
        }
        const unheld = ActorContext.adoptableActors().filter(actor => !held.has(actor.id)).length;
        const defined = FqCardEngineModule.handBarList.length;
        const wanted = Math.min(defined + unheld - free, FqCardEngineModule.handMax);
        if (wanted <= defined) {
            return 0;
        }
        // C'est le `onChange` du réglage qui crée les barres (`updateHandCount`),
        // et lui seul s'en souvient d'une session à l'autre.
        game.settings.set(FqCardEngineModule.moduleName, "HandCount", wanted);
        return wanted - defined;
    },
    /**
     * Ce que l'utilisateur peut jouer vient de changer — les droits sur un
     * personnage, le groupe principal ou ses membres : les barres s'y accordent.
     * Se restaurent la barre qui ne tient PAS un personnage jouable — vide, elle
     * attendait peut-être celui-ci ; orpheline, elle lâche le sien — et celle
     * qui n'avait fait qu'ADOPTER le sien, parce que ce qui est adoptable a pu
     * changer avec le groupe : le héros de l'ancienne partie cède la place à
     * celui de la nouvelle. Une barre dont le personnage a été CHOISI n'est pas
     * touchée. Puis le compte des barres d'un joueur est refait.
     *
     * C'est ce qui fait arriver sa main chez un joueur à qui l'on vient de
     * confier une fiche, et changer ses barres de héros quand une nouvelle
     * partie devient le groupe principal, sans rechargement ni geste de sa part.
     *
     * @returns {void}
     */
    refreshPlayableBars: function () {
        for (const bar of FqCardEngineModule.handBarList) {
            if (bar?._adopted === true || !ActorContext.isPlayable(bar?.currentActor)) {
                bar.restore?.();
            }
        }
        FqCardEngineModule.ensurePlayableBars();
    },
    /**
     * Accorde les barres de l'utilisateur au combat : il lui en reste
     * EXACTEMENT une par combattant qu'il peut jouer — il en est propriétaire
     * et l'acteur porte une main FQ. Le MJ, propriétaire de tous, tient donc la
     * main de chaque héros engagé ; un joueur, celles des siens. Les barres en
     * trop sont retirées, celles qui manquent naissent (plafond `handMax`).
     *
     * Celui qui n'engage aucun personnage garde ses barres telles quelles : le
     * combat ne lui dit rien de ce qu'il veut tenir.
     *
     * Une barre qui tient déjà un combattant, et qui reste, le garde : la main
     * que l'utilisateur regardait ne change pas de personnage sous ses yeux.
     * Les autres combattants prennent les places libres, dans l'ordre du
     * combat. Un combattant tenu deux fois ne garde que sa première barre.
     *
     * Chaque barre MÉMORISE son combattant, même quand elle le tenait déjà : une
     * barre vide du MJ adopte d'elle-même l'unique héros jouable du groupe
     * principal (cf. `HandBoard.adoptableActor`), et cette adoption, qui n'est
     * écrite nulle part, se défait dès qu'un second héros reçoit sa main. La
     * tenir pour acquise laissait ce combattant sans barre à la restauration
     * suivante.
     *
     * Les barres retirées oublient leur personnage : sans cela, une barre
     * ajoutée plus tard avec le bouton + ressusciterait le héros d'un combat
     * passé.
     *
     * L'acteur de chaque barre est retenu AVANT que le nombre de barres ne
     * change : une barre qui naît rend son gabarit de façon asynchrone et, le
     * rendu fini, restaure son acteur depuis son drapeau. Le désigner après
     * coup se ferait écraser par cette restauration, qui relirait l'acteur
     * d'avant.
     *
     * N'écrit que chez l'utilisateur courant : chaque client accorde les
     * barres du sien.
     *
     * @param {object} [combat] - Le combat ; à défaut, celui que l'utilisateur regarde.
     *
     * @returns {Promise<number>} Le nombre de barres désignées, nées ou retirées (0 si tout était en place).
     */
    ensureCombatBars: async function (combat = game.combat) {
        const mine = [...(CombatView.fighters(combat)?.values() ?? [])]
            .filter(actor => ActorContext.isPlayable(actor))
            .slice(0, FqCardEngineModule.handMax);
        if (mine.length === 0) {
            return 0;
        }
        const moduleName = FqCardEngineModule.moduleName;
        const bars = new Map(FqCardEngineModule.handBarList.map(bar => [bar.id, bar]));
        const stored = index => game.user.getFlag?.(moduleName, HandBoard.actorFlag(index));
        // Une barre encore en train de naître n'a pas restauré son acteur :
        // c'est ce qu'elle a mémorisé qui dit ce qu'elle tiendra.
        const heldBy = index => bars.get(index)?.currentActor?.id ?? stored(index);

        const seats = new Array(mine.length).fill(null);
        for (const index of seats.keys()) {
            const actor = mine.find(fighter => fighter.id === heldBy(index));
            if (actor && !seats.includes(actor)) {
                seats[index] = actor;
            }
        }
        const waiting = mine.filter(actor => !seats.includes(actor));
        for (const index of seats.keys()) {
            seats[index] ??= waiting.shift();
        }

        const moved = [...seats.keys()].filter(index => stored(index) !== seats[index].id);
        for (const index of moved) {
            await game.user.setFlag(moduleName, HandBoard.actorFlag(index), seats[index].id);
        }
        for (let index = seats.length; index < FqCardEngineModule.handMax; index++) {
            if (stored(index)) {
                await game.user.unsetFlag(moduleName, HandBoard.actorFlag(index));
            }
        }
        const resized = Math.abs(bars.size - seats.length);
        if (resized > 0) {
            // C'est le `onChange` du réglage qui crée ou retire les barres
            // (`updateHandCount`), et lui seul s'en souvient d'une session à
            // l'autre.
            await game.settings.set(moduleName, "HandCount", seats.length);
        }
        const kept = moved.filter(index => bars.has(index));
        for (const index of kept) {
            bars.get(index).setActorOption?.(seats[index]);
        }

        return kept.length + resized;
    },
    /**
     * Accorde les barres à un combat UNE fois par combat et par client : à son
     * démarrage, ou à l'arrivée du client dans un combat déjà démarré. Passé ce
     * moment l'utilisateur dispose de ses barres : celle qu'il ajoute ou
     * redésigne en cours de combat ne lui est pas reprise au round suivant.
     *
     * Ne regarde que le combat affiché : un combat démarré sur une autre scène
     * n'est pas celui que l'utilisateur joue.
     *
     * @param {object} [combat] - Le combat qui vient de changer ; à défaut, celui que l'utilisateur regarde.
     *
     * @returns {Promise<number>} Le nombre de barres désignées, nées ou retirées.
     */
    provideCombatBars: async function (combat = game.combat) {
        if (!combat?.started || combat !== game.combat || providedCombats.has(combat)) {
            return 0;
        }
        providedCombats.add(combat);
        return FqCardEngineModule.ensureCombatBars(combat);
    },
    /**
     * Le nombre de barres réellement affichées, borné au nombre de barres
     * définies. Le réglage `HandVisibleCount` vaut 0 tant que l'utilisateur n'a
     * rien masqué : toutes les barres sont alors visibles.
     *
     * @returns {number} Le nombre de barres à afficher (au moins 1).
     */
    visibleHandCount: function () {
        const total = FqCardEngineModule.handBarList.length;
        const raw = Number(game.settings.get(FqCardEngineModule.moduleName, "HandVisibleCount")) || 0;
        if (raw <= 0 || raw >= total) {
            return total;
        }
        return Math.max(1, raw);
    },
    /**
     * Change le nombre de barres affichées. Le réarrangement suit, déclenché
     * par le `onChange` du réglage.
     *
     * @param {number} value - Le nombre de barres à afficher, ou 0 pour toutes.
     *
     * @returns {void}
     */
    setVisibleHandCount: function (value) {
        // Le réarrangement est déclenché par le `onChange` du réglage : le faire
        // ici en plus le ferait sur l'ancienne valeur, l'écriture étant asynchrone.
        game.settings.set(FqCardEngineModule.moduleName, "HandVisibleCount", Math.max(0, value));
    },
    /**
     * Affiche une barre de plus : la première barre masquée reparaît, et s'il
     * n'y en a aucune, une barre de plus est définie (plafond `handMax`).
     *
     * @returns {void}
     */
    showMoreHandBars: function () {
        const total = FqCardEngineModule.handBarList.length;
        const shown = FqCardEngineModule.visibleHandCount();
        if (shown < total) {
            FqCardEngineModule.setVisibleHandCount(shown + 1);
            return;
        }
        if (total >= FqCardEngineModule.handMax) {
            return;
        }
        // Une barre de plus à définir : `updateHandCount` la crée et remet
        // l'affichage à « toutes », la nouvelle barre comprise.
        game.settings.set(FqCardEngineModule.moduleName, "HandCount", total + 1);
    },
    /**
     * Affiche une barre de moins. La barre masquée n'est pas détruite : son
     * acteur, ses cartes et ses hooks lui restent, et elle reparaît dès que le
     * tour de combat revient à son acteur.
     *
     * @returns {void}
     */
    showFewerHandBars: function () {
        const shown = FqCardEngineModule.visibleHandCount();
        if (shown <= 1) {
            return;
        }
        FqCardEngineModule.setVisibleHandCount(shown - 1);
    },
    /**
     * Le rang d'une barre dans la file d'attente de l'affichage, en deux clés :
     * le palier, puis l'ordre au sein du palier. Les barres de plus petit rang
     * sont celles que l'on montre quand toutes ne tiennent pas à l'écran.
     *
     * En combat, une barre passe devant les autres à mesure que le tour de son
     * acteur approche : celle de l'acteur qui joue vient en tête, puis celle du
     * suivant, et ainsi de suite — une seule barre affichée suit donc le tour de
     * combat. Viennent ensuite les barres dont l'acteur ne combat pas, puis
     * celles qui n'ont pas d'acteur, dans l'ordre de leurs indices.
     *
     * @param {object} bar - La barre de main considérée.
     *
     * @returns {{tier: number, order: number}} Ses deux clés de rang, croissantes de la plus montrée à la moins montrée.
     */
    handBarPriority: function (bar) {
        const id = bar?.id ?? 0;
        const actorId = bar?.currentActor?.id;
        if (!actorId) {
            return {tier: 2, order: id};
        }
        const combat = game.combat;
        const turns = combat?.turns ?? [];
        const index = turns.findIndex(c => c.actor?.id === actorId);
        if (index < 0 || typeof combat?.turn !== "number") {
            return {tier: 1, order: id};
        }
        return {tier: 0, order: (index - combat.turn + turns.length) % turns.length};
    },
    /**
     * Masque les barres qui dépassent le nombre affiché, en gardant celles dont
     * le tour est le plus proche (cf. {@link handBarPriority}).
     *
     * Une barre masquée n'est pas détruite : elle garde son acteur, ses cartes
     * et ses hooks, et continue de se tenir à jour — « afficher moins de mains »
     * n'est qu'une vue, jamais une perte. Quand elle reparaît, ses descriptions
     * sont réajustées : `fitDescriptionSize` ne mesure rien sur un élément
     * masqué, et les cartes rendues pendant ce temps garderaient sinon une
     * taille de police inadaptée.
     *
     * @returns {void}
     */
    applyHandVisibility: function () {
        const bars = FqCardEngineModule.handBarList.filter(bar => bar?.html?.[0]);
        const shown = FqCardEngineModule.visibleHandCount();

        let visible = bars;
        if (bars.length > shown) {
            const ranked = [...bars].sort(function (a, b) {
                const ka = FqCardEngineModule.handBarPriority(a);
                const kb = FqCardEngineModule.handBarPriority(b);
                return (ka.tier - kb.tier) || (ka.order - kb.order) || (a.id - b.id);
            });
            visible = ranked.slice(0, shown);
        }

        const keep = new Set(visible);
        for (const bar of bars) {
            const element = bar.html[0];
            const hide = !keep.has(bar);
            const wasHidden = element.classList.contains("fq-hand--off");
            element.classList.toggle("fq-hand--off", hide);
            if (wasHidden && !hide) {
                bar.refitCardDescriptions?.();
            }
        }
    },
    /**
     * Le rang de tri d'une barre dans la pile, en deux clés : le palier, puis
     * l'ordre au sein du palier. Une barre dont l'acteur combat est au palier 1,
     * sous celles du palier 0 (acteur absent du combat, ou aucun acteur), qui
     * gardent entre elles l'ordre naturel de leurs indices.
     *
     * Dans le combat, l'ordre descend du tour le plus lointain au tour courant :
     * l'acteur qui joue reçoit le dernier rang, celui qui joue ensuite le rang
     * juste au-dessus, et ainsi de suite — la file se lit de bas en haut.
     *
     * @param {object} bar - La barre de main considérée.
     *
     * @returns {{tier: number, order: number}} Ses deux clés de tri, croissantes du haut vers le bas.
     */
    handBarRank: function (bar) {
        const combat = game.combat;
        const turns = combat?.turns ?? [];
        const actorId = bar?.currentActor?.id;
        const index = actorId ? turns.findIndex(c => c.actor?.id === actorId) : -1;
        // Un combat qui n'a pas commencé n'a pas de tour courant : il n'y a alors
        // personne à faire descendre, et l'ordre naturel vaut pour tous.
        if (index < 0 || typeof combat?.turn !== "number") {
            return {tier: 0, order: bar?.id ?? 0};
        }
        return {tier: 1, order: turns.length - 1 - ((index - combat.turn + turns.length) % turns.length)};
    },
    /**
     * Ordonne les barres de main à l'écran : l'acteur dont c'est le tour descend
     * tout en bas de la pile, au plus près de ses cartes, et les autres
     * combattants s'empilent au-dessus de lui dans l'ordre du combat (cf.
     * {@link handBarRank}). Hors combat, les barres reprennent l'ordre de leurs
     * indices.
     *
     * Le réordonnancement est animé : chaque barre qui change de place est
     * d'abord replacée là où elle était, puis relâchée vers sa nouvelle place
     * (technique FLIP), afin que l'œil suive le mouvement au lieu de le subir.
     *
     * Ne touche à rien quand l'ordre affiché est déjà le bon : remettre un nœud
     * là où il est le détacherait tout de même du document, ce qui interromprait
     * un glisser-déposer de carte en cours.
     *
     * Décide d'abord QUI s'affiche (cf. {@link applyHandVisibility}) : les deux
     * questions n'en font qu'une, puisque c'est le tour de combat qui tranche.
     * Désigne enfin la main principale et les miniatures (cf. `HandLayout.apply`),
     * qui se lisent sur l'ordre obtenu : la dernière barre de la pile passe
     * devant.
     *
     * @returns {void}
     */
    sortHandBars: function () {
        const container = document.getElementById("fq-card-engine-hands-container");
        if (!container) return;

        FqCardEngineModule.applyHandVisibility();
        reorderHandBars(container);
        HandLayout.apply();
    },
    /**
     * Redessine les cartes de toutes les barres de main.
     *
     * @returns {void}
     */
    rerender: function () {
        $(FqCardEngineModule.handBarList).each(function (i, h) {
            h.renderCards();
        });
    },
    /**
     * Restaure l'état persistant de toutes les barres de main.
     *
     * @returns {void}
     */
    restore: function () {
        $(FqCardEngineModule.handBarList).each(function (i, h) {
            h.restore();
        });
    },
    /**
     * Recalcule l'indice de barre par acteur pour toutes les barres de main.
     *
     * @returns {void}
     */
    updatePlayerBarCounts() {
        $(FqCardEngineModule.handBarList).each(function (i, h) {
            h.updatePlayerBarCount();
        });
    },
};
