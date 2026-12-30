/**
 * Dossier des sons du module : tous les chemins de sons en partent.
 *
 * @type {string}
 */
export const SOUND_PATH = "modules/fq-card-engine/sounds/";

/**
 * Les fichiers des sons d'ÉVÉNEMENTS, relatifs à {@link SOUND_PATH}. À la
 * différence du son d'une carte, tiré au hasard dans le dossier de son type de
 * dégâts, chaque événement a UN fichier.
 *
 * Pour changer le son d'un événement : déposer le fichier dans `sounds/` et
 * écrire son chemin sur sa ligne. Rien d'autre n'est à changer.
 *
 * - `ui` : les sons d'interface, entendus du seul joueur qui agit (voir
 *   `UiSound`) ;
 * - `critical` : l'accent d'un coup critique, entendu de toute la table
 *   par-dessus le son de la carte (voir `Fx.handleSpecialEffect`) ;
 * - `defeat` : la chute d'un combattant tombé à 0 point de vie, entendue de
 *   toute la table (voir `Fx.playDefeat`).
 *
 * @type {object}
 */
export const soundEffectData = Object.freeze({
    ui: Object.freeze({
        // La carte jouée quitte la main.
        play: "card/play.mp3",
        // Les cartes piochées se dévoilent.
        draw: "card/draw.mp3",
        // Une carte est sacrifiée contre un point d'action.
        sacrifice: "card/sacrifice.mp3",
        // Une carte réactive est préparée.
        prepare: "card/prepare.mp3",
        // Un jeu est refusé : saisie incomplète, cible hors de portée,
        // ressource manquante…
        refuse: "card/refuse.mp3"
    }),
    critical: "card/critical.mp3",
    defeat: Object.freeze({
        // Le sbire se dissipe.
        minion: "generic/minion_falling.mp3",
        // Le PNJ s'effondre.
        npc: "generic/npc_falling.mp3"
    })
});
