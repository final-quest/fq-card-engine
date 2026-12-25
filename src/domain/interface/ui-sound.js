import {SOUND_PATH, soundEffectData} from "../system/fx/soundEffectData.js";

// Le réglage par lequel chaque joueur coupe ses sons d'interface.
const SETTING = "UiSounds";

/**
 * Sons d'interface : le retour sonore des gestes du joueur sur ses cartes —
 * jouer, piocher, sacrifier, préparer, se voir refuser un jeu. Seul le joueur
 * qui agit les entend : rien n'est diffusé, à l'inverse du son d'une carte
 * (voir `Fx`), que toute la table entend.
 *
 * Chaque joueur peut les couper (réglage « Sons d'interface »). Leur volume
 * suit celui de l'interface de Foundry, comme tout son joué sur ce canal.
 *
 * Les fichiers sont ceux de `soundEffectData.ui`. Un son ne se superpose pas
 * à lui-même : rejouer un événement coupe sa lecture précédente, pour que
 * trois refus de suite ne fassent pas trois sons empilés.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class UiSound {

    /** Les événements qui ont un son. */
    static EVENT = Object.freeze({
        PLAY: "play",
        DRAW: "draw",
        SACRIFICE: "sacrifice",
        PREPARE: "prepare",
        REFUSE: "refuse"
    });

    /**
     * Volume d'un son d'interface : en retrait de celui d'une carte
     * (`Fx.CARD_VOLUME`), qu'il accompagne sans le couvrir.
     */
    static VOLUME = 0.3;

    /**
     * La lecture en cours de chaque événement.
     *
     * @type {Map<string, Promise<?object>>}
     */
    static #playing = new Map();

    /**
     * Indique si le joueur garde ses sons d'interface. Faute de réglage
     * lisible, ils restent actifs : c'est leur valeur par défaut.
     *
     * @returns {boolean} True si les sons d'interface sont à jouer.
     */
    static get enabled() {
        try {
            return game.settings.get(FqCardEngineModule.moduleName, SETTING) !== false;
        } catch {
            return true;
        }
    }

    /**
     * Joue le son d'un événement, pour le seul joueur local. Sans son pour
     * cet événement, ou sons d'interface coupés, ne fait rien. Ne lève jamais :
     * un son qui ne part pas ne doit rien empêcher du geste qu'il accompagne.
     *
     * @param {string} event - L'événement, l'une des valeurs de {@link UiSound.EVENT}.
     *
     * @returns {void}
     */
    static play(event) {
        const file = soundEffectData.ui[event];
        if (!file || !UiSound.enabled) {
            return;
        }
        UiSound.#silence(event);
        let playback;
        try {
            playback = foundry.audio.AudioHelper.play({
                src: SOUND_PATH + file,
                volume: UiSound.VOLUME,
                autoplay: true,
                loop: false
            }, false);
        } catch (error) {
            console.error("fq-card-engine | Son d'interface impossible", error);
            return;
        }
        UiSound.#playing.set(event, Promise.resolve(playback).catch(error => {
            console.error("fq-card-engine | Son d'interface impossible", error);
            return null;
        }));
    }

    /**
     * Coupe la lecture en cours d'un événement, s'il y en a une.
     *
     * @param {string} event - L'événement à faire taire.
     *
     * @returns {void}
     */
    static #silence(event) {
        const previous = UiSound.#playing.get(event);
        if (!previous) {
            return;
        }
        UiSound.#playing.delete(event);
        previous
            .then(sound => sound?.stop?.())
            .catch(error => console.error("fq-card-engine | Arrêt d'un son d'interface impossible", error));
    }
}
