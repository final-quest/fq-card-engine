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
