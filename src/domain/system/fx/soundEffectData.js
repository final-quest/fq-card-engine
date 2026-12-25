/**
 * Dossier des sons du module : tous les chemins de sons en partent.
 *
 * @type {string}
 */
export const SOUND_PATH = "modules/fq-card-engine/sounds/";

/**
 * Le son PROVISOIRE des événements qui n'ont pas encore le leur : un son déjà
 * présent dans le module, celui d'un sort nécrotique. Il n'est là que pour que
 * chaque événement se fasse entendre en attendant son fichier définitif — il
 * dure plus de trois secondes, bien plus que le geste qu'il accompagne.
 *
 * @type {string}
 */
export const PLACEHOLDER_SOUND = "necrotic/1.mp3";

/**
 * Les fichiers des sons d'ÉVÉNEMENTS, relatifs à {@link SOUND_PATH}. À la
 * différence du son d'une carte, tiré au hasard dans le dossier de son type de
 * dégâts, chaque événement a UN fichier.
 *
 * Pour donner son propre son à un événement : déposer le fichier dans
 * `sounds/` et remplacer `PLACEHOLDER_SOUND`, sur sa ligne, par son chemin
 * (par exemple `"ui/draw.mp3"`). Rien d'autre n'est à changer.
 *
 * - `ui` : les sons d'interface, entendus du seul joueur qui agit (voir
 *   `UiSound`) ;
 * - `critical` : l'accent d'un coup critique, entendu de toute la table
 *   par-dessus le son de la carte (voir `Fx.handleSpecialEffect`).
 *
 * @type {object}
 */
export const soundEffectData = Object.freeze({
    ui: Object.freeze({
        // La carte jouée quitte la main.
        play: PLACEHOLDER_SOUND,
        // Les cartes piochées se dévoilent.
        draw: PLACEHOLDER_SOUND,
        // Une carte est sacrifiée contre un point d'action.
        sacrifice: PLACEHOLDER_SOUND,
        // Une carte réactive est préparée.
        prepare: PLACEHOLDER_SOUND,
        // Un jeu est refusé : saisie incomplète, cible hors de portée,
        // ressource manquante…
        refuse: PLACEHOLDER_SOUND
    }),
    critical: PLACEHOLDER_SOUND
});
