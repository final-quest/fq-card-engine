import Constants from "../../constants.js";
import TokenRef from "../shared/token-ref.js";

/**
 * La fonction qui porte l'annonce à toute la table, ou null tant que la couche
 * socket ne s'est pas annoncée.
 * @type {?function(ReactiveAnnouncement): *}
 */
let broadcaster = null;

/**
 * Ce qui traverse le réseau pour annoncer une carte réactive : des références,
 * jamais un visuel. Chaque client dessine la carte d'après SON exemplaire du
 * document — rien de ce qu'un joueur envoie n'est écrit tel quel chez un autre.
 *
 * @typedef {object} ReactiveAnnouncement
 * @property {string}  token  - La référence du jeton du porteur (cf. {@link TokenRef}).
 * @property {string}  card   - L'uuid de la carte, encore dans la main du porteur.
 * @property {?string} choice - Le nom du choix joué.
 * @property {*}       xValue - La valeur de X retenue à la préparation, ou null.
 * @property {*}       yValue - La valeur de Y retenue à la préparation, ou null.
 * @property {boolean} hidden - True si la carte se joue face cachée : seul son dos est montré.
 */

/**
 * Enregistre la fonction chargée de porter l'annonce à tous les clients.
 *
 * Ce point d'entrée existe pour que le moteur n'importe ni l'interface ni la
 * couche socket : c'est elle qui vient s'annoncer, comme pour la fenêtre de
 * résultat (`registerResultBroadcaster`).
 *
 * @param {?function(ReactiveAnnouncement): *} fn - La fonction de diffusion.
 *
 * @returns {void}
 */
export function registerReactiveRevealBroadcaster(fn) {
    broadcaster = fn;
}

/**
 * L'ANNONCE d'une carte réactive qui se déclenche.
 *
 * Une carte préparée part d'elle-même, hors du tour de son porteur : personne
 * n'a fait un geste, et sans annonce la table ne voit que des points de vie qui
 * bougent. Au moment où la carte est jouée pour de bon, elle se révèle donc
 * au-dessus du jeton de son porteur, chez TOUS les clients.
 *
 * Purement cosmétique : rien n'attend l'annonce, et une annonce qui échoue est
 * consignée sans jamais faire échouer le jeu de la carte.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ReactiveAnnounce {

    /**
     * Annonce à toute la table la carte que le moteur vient de jouer seul. Sans
     * jeton du porteur sur la scène affichée, il n'y a nulle part où la montrer :
     * rien n'est envoyé.
     *
     * @param {Card}    card        - La carte jouée, encore dans la main.
     * @param {?object} cardContent - Le choix joué.
     * @param {?object} fd          - L'instantané du formulaire de la préparation (XXX, YYY, down…).
     *
     * @returns {void}
     */
    static announce(card, cardContent, fd) {
        const token = TokenRef.of(Constants.myToken);
        if (!broadcaster || !token || !card?.uuid) {
            return;
        }
        const report = error => console.error("fq-card-engine | Annonce de la carte réactive impossible", error);
        try {
            Promise.resolve(broadcaster({
                token,
                card: card.uuid,
                choice: cardContent?.name ?? null,
                xValue: fd?.XXX ?? null,
                yValue: fd?.YYY ?? null,
                // Même règle que le message de chat : une carte jouée face cachée ne se montre pas.
                hidden: card.face == null || !!fd?.down
            })).catch(report);
        } catch (error) {
            report(error);
        }
    }
}
