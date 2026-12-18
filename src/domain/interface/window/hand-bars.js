import HandBoard from "./hand-board.js";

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
     * @returns {void}
     */
    sortHandBars: function () {
        const container = document.getElementById("fq-card-engine-hands-container");
        if (!container) return;

        const bars = FqCardEngineModule.handBarList
            .filter(bar => bar?.html?.[0]?.parentElement === container);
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
